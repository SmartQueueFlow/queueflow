import { randomUUID } from "node:crypto";
import type { Admission, Counter, Service } from "../../../shared/v2";
import { demand } from "./access";
import {
  conflict,
  digest,
  fields,
  id,
  proxy,
  str,
  type Handler,
  type Context,
} from "./http";
import {
  check,
  counter,
  counterKey,
  get,
  page,
  put,
  remove,
  save,
  service,
  serviceKey,
  staff,
  staffKey,
  type Write,
} from "./store";

function admission(value: unknown): Admission {
  demand(
    value === "OPEN" || value === "PAUSED" || value === "CLOSED",
    "Invalid admission status.",
  );
  return value;
}
export const unique = (parent: string, name: string) =>
  "NAME#" + parent + "#" + digest(name.normalize("NFKC").toLowerCase());
async function rename(
  parent: string,
  old: string | undefined,
  name: string,
  owner: string,
  archive: boolean,
) {
  const before = old && unique(parent, old),
    after = unique(parent, name);
  const writes: Write[] = [];
  if (before && (archive || before !== after)) writes.push(remove(before, 1));
  if (!archive && before !== after) {
    conflict(!(await get(after)), "That name is already in use.");
    writes.push(put(after, { owner }));
  }
  return writes;
}
async function assign({ body, params, actor, action }: Context) {
  const release = action === "release";
  fields(
    body,
    "serviceId",
    "version",
    ...(release ? [] : ["staffSub", "staffVersion"]),
  );
  const sid = id(body.serviceId),
    cid = id(params.counterId);
  const s = await service(sid),
    c = await counter(sid, cid);
  conflict(
    c.version === body.version &&
      s.status !== "ARCHIVED" &&
      c.status !== "ARCHIVED",
  );
  const writes = [check(serviceKey(sid), s.version)];
  const previous = c.assignedStaffSub;
  if (previous) {
    const old = await staff(previous);
    conflict(old.assignedCounterId === cid && old.assignedServiceId === sid);
    conflict(
      c.status === "PAUSED" &&
        (!c.currentTicketId || (old.status === "DISABLED" && !release)),
      "Pause this counter and finish the current ticket first.",
    );
    conflict(
      !release || !c.waitingCount,
      "Choose a replacement to preserve the line.",
    );
    writes.push(
      save(staffKey(previous), {
        ...old,
        assignedCounterId: undefined,
        assignedServiceId: undefined,
      }),
    );
  } else conflict(!release);
  const next = release ? undefined : id(body.staffSub);
  if (next) {
    const person = await staff(next);
    conflict(
      !person.assignedCounterId &&
        person.status === "ACTIVE" &&
        person.version === body.staffVersion,
      "Staff selection changed. Choose an available employee.",
    );
    writes.push(
      save(staffKey(next), {
        ...person,
        assignedCounterId: cid,
        assignedServiceId: sid,
      }),
    );
  }
  writes.push(
    save(counterKey(sid, cid), {
      ...c,
      assignedStaffSub: next,
      suspended: false,
    }),
    put("HANDOVER#" + randomUUID(), {
      actor,
      previous,
      next,
      sid,
      cid,
      current: c.currentTicketId,
      at: new Date().toISOString(),
    }),
  );
  return { writes, data: { counterId: cid } };
}
export const work: Handler = async (ctx) => {
  const { action, body, params, query } = ctx;
  const cursor = query.cursor;
  if (action === "assign" || action === "release") return assign(ctx);
  if (action === "listServices")
    return { data: await page<Service>("SERVICE#", cursor) };
  const sid =
    action === "newService" ? randomUUID() : id(params.id ?? query.serviceId);
  const s = action === "newService" ? undefined : await service(sid);
  if (action === "service") return { data: s! };
  if (!s || action === "editService" || action === "archiveService") {
    const archive = action === "archiveService";
    fields(
      body,
      ...(s ? ["version"] : []),
      ...(archive
        ? []
        : ["name", "description", "defaultServiceSeconds", "status"]),
    );
    if (s) conflict(s.version === body.version && s.status !== "ARCHIVED");
    const name = str(body.name ?? s?.name),
      description = str(body.description ?? s?.description ?? "", 500, 0);
    const seconds =
      body.defaultServiceSeconds ?? s?.defaultServiceSeconds ?? 300;
    demand(
      typeof seconds === "number" &&
        Number.isSafeInteger(seconds) &&
        seconds > 0 &&
        seconds <= 86400,
      "Enter a duration up to 24 hours.",
    );
    const status = archive
      ? "ARCHIVED"
      : admission(body.status ?? s?.status ?? "PAUSED");
    if (archive) conflict(!s?.children, "Archive all counters first.");
    if (archive || status === "CLOSED")
      conflict(!s?.liveTickets, "Drain all tickets first.");
    const publicServiceId = s?.publicServiceId ?? randomUUID();
    const record: Service = {
      serviceId: sid,
      name,
      description,
      defaultServiceSeconds: seconds,
      publicServiceId,
      status,
      version: s?.version ?? 0,
      lastCounter: s?.lastCounter ?? 0,
      children: s?.children ?? 0,
      liveTickets: s?.liveTickets ?? 0,
    };
    const writes = await rename("services", s?.name, name, sid, archive);
    if (!s) writes.push(put("PUBLIC#" + publicServiceId, { serviceId: sid }));
    writes.push(save(serviceKey(sid), record));
    return { data: { serviceId: sid }, writes };
  }
  demand(s.status !== "ARCHIVED", "Archived service.", 404);
  if (action === "listCounters" || action === "assignments")
    return { data: await page<Counter>(counterKey(sid), cursor) };
  const cid = action === "newCounter" ? randomUUID() : id(params.counterId);
  const c = action === "newCounter" ? undefined : await counter(sid, cid);
  if (action === "counter") return { data: c! };
  const archive = action === "archiveCounter";
  fields(
    body,
    ...(c ? ["version"] : []),
    ...(archive ? [] : ["label", "status"]),
  );
  if (c) conflict(c.version === body.version && c.status !== "ARCHIVED");
  const label = str(body.label ?? c?.label);
  const status = archive
    ? "ARCHIVED"
    : admission(body.status ?? c?.status ?? "PAUSED");
  if (archive || status === "CLOSED")
    conflict(!c?.currentTicketId && !c?.waitingCount, "Finish the line first.");
  if (archive) conflict(!c?.assignedStaffSub, "Release the employee first.");
  if (c?.suspended)
    conflict(
      status === "PAUSED",
      "Replace or reactivate the disabled employee first.",
    );
  const record: Counter = {
    serviceId: sid,
    counterId: cid,
    ordinal: s.lastCounter + 1,
    waitingCount: 0,
    lastNumber: 0,
    version: 0,
    ...c,
    label,
    status,
  };
  const writes = await rename(sid, c?.label, label, cid, archive);
  writes.push(save(counterKey(sid, cid), record));
  writes.push(
    !c || archive
      ? save(serviceKey(sid), {
          ...s,
          lastCounter: s.lastCounter + (c ? 0 : 1),
          children: s.children + (archive ? -1 : 1),
        })
      : check(serviceKey(sid), s.version),
  );
  return { data: { counterId: cid }, writes };
};
export const handler = proxy("work", work);
