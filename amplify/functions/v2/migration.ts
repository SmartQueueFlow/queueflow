import { randomUUID } from "node:crypto";
import { digest } from "./http";
import {
  counterKey,
  put,
  scope,
  serviceKey,
  staffKey,
  type Write,
} from "./store";
import { unique } from "./work";
import type { Counter, Service, StaffProfile } from "../../../shared/v2";
import type { QueueRecord } from "../../storage/keys";
import { observe, recent } from "./eta";
import type { Ticket } from "./tickets";

export type Row = Record<string, any>;
export interface Inventory {
  queues: QueueRecord[];
  tickets: Row[];
  waiting: Row[];
}
export function plan({ queues, tickets, waiting }: Inventory) {
  const blockers: string[] = [],
    names = new Set<string>();
  const legacy = tickets.filter((r) => r.queueId !== scope());
  if (legacy.some((r) => "v2ExpiresAt" in r))
    blockers.push("Legacy TTL attribute collision");
  const map = queues.map((q) => {
    const sid = "legacy-" + digest(q.queueId).slice(0, 32);
    const cid = sid + "-1";
    const history = legacy.filter(
      (r) => r.queueId === q.queueId && r.recordKey.startsWith("TICKET#"),
    );
    const lock = unique("services", q.name.trim());
    if (names.has(lock)) blockers.push(q.queueId + " duplicate name");
    names.add(lock);
    if (
      !q.name.trim() ||
      [...q.name.trim()].length > 80 ||
      !Number.isSafeInteger(q.version) ||
      q.version < 0 ||
      !Number.isSafeInteger(q.lastNumber) ||
      q.lastNumber < 0
    )
      blockers.push(q.queueId + " invalid metadata");
    if (q.status !== "PAUSED" || q.currentTicketId !== undefined)
      blockers.push(q.queueId + " open or occupied");
    if (
      history.some(
        (t) =>
          !Number.isSafeInteger(t.number) ||
          t.number < 1 ||
          t.number > q.lastNumber,
      ) ||
      new Set(history.map((t) => t.number)).size !== history.length
    )
      blockers.push(q.queueId + " inconsistent history");
    return {
      queueId: q.queueId,
      serviceId: sid,
      counterId: cid,
      lastNumber: q.lastNumber,
      history: history.length,
    };
  });
  if (waiting.some((w) => !w.queueId.startsWith(scope() + "#")))
    blockers.push("Legacy FIFO is not empty");
  if (
    legacy.some(
      (t) =>
        !queues.some((q) => q.queueId === t.queueId) ||
        t.recordKey.startsWith("ACTIVE#") ||
        (t.recordKey.startsWith("TICKET#") &&
          !["CANCELLED", "COMPLETED"].includes(t.status)),
    )
  )
    blockers.push("Orphaned records, active locks or nonterminal tickets");
  return { map, blockers };
}
export function migration(inventory: Inventory) {
  const report = plan(inventory),
    batches: Write[][] = [];
  if (report.blockers.length) return { report, batches };
  const existing = new Map(
    inventory.tickets
      .filter((r) => r.queueId === scope())
      .map((r) => [r.recordKey, r.data]),
  );
  for (const [i, m] of report.map.entries()) {
    const q = inventory.queues[i],
      sid = m.serviceId,
      cid = m.counterId;
    const marker = "MIGRATED#" + sid;
    if (existing.has(marker)) {
      const s = existing.get(serviceKey(sid)),
        c = existing.get(counterKey(sid, cid));
      if (
        !s ||
        !c ||
        existing.get(marker).lastNumber !== q.lastNumber ||
        c.lastNumber < q.lastNumber ||
        existing.get("PUBLIC#" + s.publicServiceId)?.serviceId !== sid
      )
        report.blockers.push(q.queueId + " mapping drift");
      continue;
    }
    const s: Service = {
      serviceId: sid,
      publicServiceId: randomUUID(),
      name: q.name.trim(),
      description: "",
      defaultServiceSeconds: 300,
      status: "PAUSED",
      version: 1,
      lastCounter: 1,
      children: 1,
      liveTickets: 0,
    };
    const c: Counter = {
      serviceId: sid,
      counterId: cid,
      label: "Counter 1",
      ordinal: 1,
      lastNumber: q.lastNumber,
      waitingCount: 0,
      status: "PAUSED",
      version: 1,
    };
    const writes = [
      put(marker, m),
      put(serviceKey(sid), s),
      put(counterKey(sid, cid), c),
      put("PUBLIC#" + s.publicServiceId, { serviceId: sid }),
      put(unique("services", s.name), { owner: sid }),
      put(unique(sid, c.label), { owner: cid }),
    ];
    if (writes.some((w) => existing.has(w.Put!.Item!.recordKey)))
      report.blockers.push(q.queueId + " conflicting destination");
    batches.push([
      {
        ConditionCheck: {
          TableName: process.env.QUEUE_TABLE!,
          Key: { queueId: q.queueId },
          ConditionExpression:
            "#v = :v AND #s = :paused AND lastNumber = :last AND attribute_not_exists(currentTicketId)",
          ExpressionAttributeNames: { "#v": "version", "#s": "status" },
          ExpressionAttributeValues: {
            ":v": q.version,
            ":paused": "PAUSED",
            ":last": q.lastNumber,
          },
        },
      },
      ...writes,
    ]);
  }
  return { report, batches: report.blockers.length ? [] : batches };
}
export function backfill(profile: StaffProfile) {
  const invite = "INVITE#" + digest(profile.workEmail);
  return [
    put(staffKey(profile.sub), profile),
    put("CODE#" + profile.employeeCode, { key: invite }),
    put(invite, { version: 1, code: profile.employeeCode, state: "DONE" }),
  ];
}
export function reconcile({ tickets, waiting }: Inventory) {
  const rows = tickets.filter((r) => r.queueId === scope());
  const all = (prefix: string) =>
    rows.filter((r) => r.recordKey.startsWith(prefix)).map((r) => r.data);
  const visits = all("VISIT#") as Ticket[],
    counters = all("COUNTER#") as Counter[],
    services = all("SERVICE#") as Service[];
  const issues: string[] = [];
  const fifo = waiting.filter((w) => w.queueId.startsWith(scope() + "#"));
  const active = visits.filter((t) =>
    ["WAITING", "CALLED", "IN_SERVICE"].includes(t.status),
  );
  const reservations = all("GUEST#").filter((r) => r.activeTicketId);
  if (
    active.length !== reservations.length ||
    active.some(
      (t) =>
        !rows.some(
          (r) =>
            r.recordKey === "GUEST#" + t.serviceId + "#" + t.guestDigest &&
            r.data.activeTicketId === t.ticketId,
        ),
    )
  )
    issues.push("Reservation mismatch");
  if (
    active.some(
      (t) =>
        !counters.some(
          (c) => c.counterId === t.counterId && c.serviceId === t.serviceId,
        ),
    ) ||
    fifo.length !== active.filter((t) => t.status === "WAITING").length
  )
    issues.push("Orphan ticket or FIFO entry");
  for (const c of counters) {
    const line = active.filter((t) => t.counterId === c.counterId);
    const queued = line.filter((t) => t.status === "WAITING"),
      slots = line.filter((t) => t.status !== "WAITING");
    if (
      queued.length !== c.waitingCount ||
      slots.length > 1 ||
      slots[0]?.ticketId !== c.currentTicketId ||
      queued.some(
        (t) =>
          t.sequence > c.lastNumber ||
          !fifo.some(
            (w) =>
              w.ticketId === t.ticketId &&
              w.queueId === scope() + "#" + c.counterId &&
              w.ticketNumber === t.sequence,
          ),
      )
    )
      issues.push("Counter imbalance " + c.counterId);
  }
  for (const s of services) {
    if (
      s.liveTickets !== active.filter((t) => t.serviceId === s.serviceId).length
    )
      issues.push("Service imbalance " + s.serviceId);
  }
  for (const [kind, ids, limit] of [
    ["counterId", counters.map((c) => c.counterId), 30],
    ["serviceId", services.map((s) => s.serviceId), 100],
  ] as const) {
    for (const id of ids) {
      const key =
        "DURATIONS#" + (kind === "counterId" ? "COUNTER#" : "SERVICE#") + id;
      const samples = recent(
        visits.filter((t) => t[kind] === id).flatMap((t) => observe(t) ?? []),
        limit,
      );
      const actual = rows.find((r) => r.recordKey === key)?.data.samples ?? [];
      if (
        samples.length !== actual.length ||
        samples.some(
          (o, i) =>
            o.ticketId !== actual[i]?.ticketId ||
            o.duration !== actual[i]?.duration ||
            o.delay !== actual[i]?.delay,
        )
      )
        issues.push("Rebuild " + key);
    }
  }
  return issues;
}
