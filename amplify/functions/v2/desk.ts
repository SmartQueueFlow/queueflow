import { record } from "./eta";
import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { CounterSnapshot } from "../../../shared/v2";
import { firstWaitingQuery } from "../../storage/keys";
import { client } from "../customer/storage";
import { demand } from "./access";
import { conflict, fields, proxy, type Handler } from "./http";
import {
  check,
  counter,
  counterKey,
  fifo,
  required,
  save,
  service,
  serviceKey,
} from "./store";
import { dequeue, project, release, ticketKey, type Ticket } from "./tickets";

function deadline(t: Ticket) {
  const seconds = Number(process.env.NO_SHOW_SECONDS || 120);
  demand(
    Number.isSafeInteger(seconds) && seconds > 0,
    "Invalid grace period.",
    409,
  );
  return Date.parse(t.calledAt!) + seconds * 1000;
}
export const desk: Handler = async ({
  action,
  params,
  body,
  profile,
  actor,
}) => {
  const cid = profile?.assignedCounterId,
    sid = profile?.assignedServiceId;
  if (action === "snapshot" && !cid) return { data: { snapshot: null } };
  demand(
    cid && sid && (action === "snapshot" || cid === params.counterId),
    "Assigned staff only.",
    403,
  );
  const c = await counter(sid, cid),
    s = await service(sid);
  demand(
    c.assignedStaffSub === actor &&
      !c.suspended &&
      s.status !== "ARCHIVED" &&
      c.status !== "ARCHIVED",
    "Assignment changed.",
    403,
  );
  const slot = c.currentTicketId
    ? await required<Ticket>(ticketKey(c.currentTicketId))
    : null;
  if (slot)
    conflict(
      slot.serviceId === sid &&
        slot.counterId === cid &&
        slot.ticketId === c.currentTicketId &&
        ["CALLED", "IN_SERVICE"].includes(slot.status),
    );
  if (action === "snapshot") {
    const snapshot: CounterSnapshot = {
      counter: c,
      service: s,
      current: slot ? project(slot, c.label) : null,
      waitedSeconds: slot?.calledAt
        ? Math.max(
            0,
            Math.floor(
              (Date.parse(slot.calledAt) - Date.parse(slot.enteredCounterAt)) /
                1000,
            ),
          )
        : undefined,
      noShowAt:
        slot?.status === "CALLED"
          ? new Date(deadline(slot)).toISOString()
          : undefined,
    };
    return { data: { snapshot } };
  }
  const key = counterKey(sid, cid),
    now = new Date().toISOString();
  if (action === "next") {
    fields(body);
    conflict(
      !slot && c.waitingCount > 0,
      "The counter is busy or nobody is waiting.",
    );
    const result = await client.send(
      new QueryCommand(
        firstWaitingQuery(process.env.WAITING_TABLE!, fifo(cid)),
      ),
    );
    const first = result.Items?.[0];
    conflict(first, "The line changed. Refresh the counter.");
    const t = await required<Ticket>(ticketKey(first.ticketId));
    conflict(
      t.serviceId === sid &&
        t.counterId === cid &&
        t.sequence === first.ticketNumber &&
        t.status === "WAITING" &&
        t.ticketId === first.ticketId,
    );
    const called: Ticket = {
      ...t,
      status: "CALLED",
      calledAt: now,
      updatedAt: now,
    };
    return {
      data: { ticketId: t.ticketId },
      writes: [
        check(serviceKey(sid), s.version),
        save(key, {
          ...c,
          currentTicketId: t.ticketId,
          waitingCount: c.waitingCount - 1,
        }),
        dequeue(t),
        save(ticketKey(t.ticketId), called),
      ],
    };
  }
  const operation = params.action;
  fields(body, "version");
  demand(
    ["start", "recall", "no-show", "complete"].includes(operation),
    "Invalid action.",
  );
  conflict(
    slot && slot.ticketId === params.ticketId && slot.version === body.version,
    "Check the latest ticket.",
  );
  conflict(
    slot.status === (operation === "complete" ? "IN_SERVICE" : "CALLED"),
    "Ticket status changed.",
  );
  const t: Ticket = { ...slot, updatedAt: now };
  const finish = operation === "complete" || operation === "no-show";
  if (operation === "start") {
    t.status = "IN_SERVICE";
    t.serviceStartedAt = now;
  }
  if (operation === "no-show") {
    conflict(Date.now() >= deadline(t), "Wait for the grace period to end.");
    t.status = "NO_SHOW";
  }
  if (operation === "complete") {
    t.status = "COMPLETED";
    t.servedBy = actor;
    t.completedAt = now;
  }
  // Recall updates the visible timestamp without restarting the original grace period.
  const writes = finish
    ? [
        ...(await release(s, t)),
        save(key, { ...c, currentTicketId: undefined }),
      ]
    : [check(key, c.version), check(serviceKey(sid), s.version)];
  writes.push(save(ticketKey(t.ticketId), t));
  return {
    data: { ticketId: t.ticketId },
    writes,
    after: t.status === "COMPLETED" ? () => record(t) : undefined,
  };
};
export const handler = proxy("desk", desk);
