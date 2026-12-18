import { estimate } from "./eta";
import { randomUUID } from "node:crypto";
import type { Service } from "../../../shared/v2";
import { countAhead } from "../customer/getMine";
import { demand } from "./access";
import { conflict, expiry, fields, id, proxy, type Handler } from "./http";
import { active, limit, overview, reason, resolve } from "./public";
import {
  check,
  counter,
  counterKey,
  fifo,
  get,
  put,
  required,
  save,
  serviceKey,
  staffKey,
  type Write,
} from "./store";
import {
  dequeue,
  enqueue,
  project,
  release,
  reservationKey,
  ticketKey,
  type Reservation,
  type Ticket,
} from "./tickets";

async function admit(s: Service, cid: string, ticket: Ticket, writes: Write[]) {
  const c = await counter(s.serviceId, cid);
  const employee = await active(c);
  conflict(
    !reason(s, c) && employee,
    "This counter is unavailable. Choose another.",
  );
  const sequence = c.lastNumber + 1;
  conflict(
    Number.isSafeInteger(sequence) && sequence > 0 && c.waitingCount >= 0,
    "Counter needs review.",
  );
  const prefix =
    s.name
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "")
      .slice(0, 3) || "Q";
  const displayNumber = [
    prefix,
    String(c.ordinal).padStart(2, "0"),
    String(sequence).padStart(3, "0"),
  ].join("-");
  const entryEstimate = (await estimate(s, c)).waitSeconds ?? undefined;
  const t = {
    ...ticket,
    sequence,
    counterId: cid,
    displayNumber,
    entryEstimate,
  };
  writes.push(
    check(staffKey(employee.sub), employee.version),
    save(counterKey(s.serviceId, cid), {
      ...c,
      lastNumber: sequence,
      waitingCount: c.waitingCount + 1,
    }),
    enqueue(t),
    save(ticketKey(t.ticketId), t),
  );
}
export const guest: Handler = async ({
  action,
  actor,
  params,
  body,
  query,
  ip,
}) => {
  const s = await resolve(params.publicId),
    sid = s.serviceId;
  if (action === "overview") return { data: await overview(s, query.cursor) };
  if (action !== "mine") await limit(ip);
  const key = reservationKey(sid, actor),
    r = await get<Reservation>(key);
  demand(
    !r?.expires || r.expires > expiry(0),
    "Recovery expired. Refresh to start again.",
    401,
  );
  const now = new Date().toISOString();
  if (action === "join") {
    fields(body, "counterId");
    conflict(
      !r?.activeTicketId,
      "You already have a ticket. Refresh to see it.",
    );
    const ticketId = randomUUID();
    const writes = [
      save(key, {
        activeTicketId: ticketId,
        latestTicketId: ticketId,
        version: r?.version ?? 0,
      }),
      save(serviceKey(sid), { ...s, liveTickets: s.liveTickets + 1 }),
    ];
    await admit(
      s,
      id(body.counterId),
      {
        serviceId: sid,
        counterId: "",
        displayNumber: "",
        sequence: 0,
        ticketId,
        guestDigest: actor,
        version: 0,
        joinedAt: now,
        enteredCounterAt: now,
        updatedAt: now,
        status: "WAITING",
      },
      writes,
    );
    return { writes, data: { ticketId } };
  }
  if (!r && action === "mine") return { data: { ticket: null } };
  demand(
    r && (action === "mine" || r.latestTicketId === params.ticketId),
    "Ticket unavailable.",
    404,
  );
  const t = await required<Ticket>(ticketKey(r.latestTicketId));
  demand(
    t.guestDigest === actor &&
      t.serviceId === sid &&
      t.ticketId === r.latestTicketId,
    "Ticket unavailable.",
    404,
  );
  const source = await counter(sid, t.counterId);
  if (action === "mine") {
    const ticket = project(t, source.label);
    if (t.status === "WAITING") {
      const peopleAhead = await countAhead(fifo(t.counterId), t.sequence);
      ticket.estimate = await estimate(s, source, peopleAhead);
      const latest = await required<Ticket>(ticketKey(t.ticketId));
      conflict(
        latest.version === t.version,
        "Ticket changed. Refresh to see your position.",
      );
    }
    return { data: { ticket } };
  }
  fields(
    body,
    "version",
    "sourceCounterId",
    ...(action === "switch" ? ["targetCounterId"] : []),
  );
  conflict(
    t.version === body.version &&
      t.status === "WAITING" &&
      t.counterId === body.sourceCounterId &&
      r.activeTicketId === t.ticketId &&
      source.waitingCount > 0,
    "Your ticket has changed. Check its latest status.",
  );
  const writes = [
    dequeue(t),
    save(counterKey(sid, t.counterId), {
      ...source,
      waitingCount: source.waitingCount - 1,
    }),
  ];
  if (action === "cancel") {
    writes.push(
      ...(await release(s, t)),
      save(ticketKey(t.ticketId), {
        ...t,
        status: "CANCELLED",
        updatedAt: now,
      }),
    );
  } else {
    const target = id(body.targetCounterId);
    conflict(target !== t.counterId, "Choose a different counter.");
    writes.push(
      check(key, r.version),
      check(serviceKey(sid), s.version),
      put("MOVE#" + t.ticketId + "#" + t.version, {
        from: t.counterId,
        to: target,
        at: now,
        previousSequence: t.sequence,
      }),
    );
    await admit(
      s,
      target,
      { ...t, enteredCounterAt: now, updatedAt: now },
      writes,
    );
  }
  return { writes, data: { ticketId: t.ticketId } };
};
export const handler = proxy("guest", guest);
