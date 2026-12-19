import type { Counter, Service, WaitEstimate } from "../../../shared/v2";
import { isContention } from "../customer/storage";
import { commit, get, save } from "./store";
import { ticketKey, type Ticket } from "./tickets";
export interface Observation {
  ticketId: string;
  at: string;
  duration: number;
  delay: number;
  error?: number;
}
interface History {
  version: number;
  samples: Observation[];
}
const counterStats = (id: string) => "DURATIONS#COUNTER#" + id;
export const serviceStats = (id: string) => "DURATIONS#SERVICE#" + id;
export function observe(t: Ticket): Observation | undefined {
  if (
    t.status !== "COMPLETED" ||
    !t.completedAt ||
    !t.serviceStartedAt ||
    !t.calledAt
  )
    return;
  const start = Date.parse(t.serviceStartedAt),
    call = Date.parse(t.calledAt);
  const duration = (Date.parse(t.completedAt) - start) / 1000,
    delay = (start - call) / 1000;
  if (!(duration > 0 && delay >= 0)) return;
  const actual = (call - Date.parse(t.enteredCounterAt)) / 1000;
  const error =
    t.entryEstimate !== undefined && actual >= 0
      ? t.entryEstimate - actual
      : undefined;
  return { ticketId: t.ticketId, at: t.completedAt, duration, delay, error };
}
export function recent(rows: Observation[], limit: number) {
  return Array.from(new Map(rows.map((o) => [o.ticketId, o])).values())
    .sort(
      (a, b) =>
        b.at.localeCompare(a.at) || b.ticketId.localeCompare(a.ticketId),
    )
    .slice(0, limit);
}
export function accuracy(rows: Observation[]) {
  const errors = rows.flatMap((o) => (o.error === undefined ? [] : [o.error]));
  if (!errors.length) return;
  return {
    count: errors.length,
    meanAbsoluteError: mean(errors.map(Math.abs)),
    bias: mean(errors),
  };
}
export async function record(t: Ticket) {
  const sample = observe(t);
  if (!sample) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    const writes = await Promise.all(
      [counterStats(t.counterId), serviceStats(t.serviceId)].map(
        async (key, index) => {
          const old = await get<History>(key);
          const samples = recent(
            [...(old?.samples ?? []), sample],
            index ? 100 : 30,
          );
          return save(key, {
            version: old?.version ?? 0,
            samples,
            accuracy: accuracy(samples),
          });
        },
      ),
    );
    try {
      await commit(writes);
      return;
    } catch (e) {
      if (!isContention(e)) throw e;
    }
  }
  throw Error("Statistics contention");
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const mean = (values: number[]) =>
  values.length ? sum(values) / values.length : 0;
export function calculate(
  fallback: number,
  local: Observation[],
  global: Observation[],
  peopleAhead: number,
  slot?: Ticket,
  available = true,
  now = Date.now(),
): WaitEstimate {
  const estimatedAt = new Date(now).toISOString();
  const unavailable = {
    estimatedAt,
    peopleAhead,
    waitSeconds: null,
    basis: "Processing unavailable",
    uncertain: true,
  };
  if (!available) return unavailable;
  const baseline =
    global.length >= 5 ? mean(global.map((s) => s.duration)) : fallback;
  const durations = local.map((s) => s.duration);
  const typical = (sum(durations) + 5 * baseline) / (local.length + 5);
  const delay = mean(local.map((s) => s.delay));
  let remaining = 0,
    uncertain = false;
  if (slot) {
    const called = slot.status === "CALLED";
    if (!called && slot.status !== "IN_SERVICE") return unavailable;
    const elapsed =
      (now -
        Date.parse((called ? slot.calledAt : slot.serviceStartedAt) ?? "")) /
      1000;
    if (!(elapsed >= 0)) return unavailable;
    if (called) {
      remaining = typical + Math.max(0, delay - elapsed);
      uncertain = elapsed > Math.max(30, delay);
    } else {
      const longer = durations.filter((d) => d > elapsed);
      remaining =
        longer.length >= 5
          ? mean(longer) - elapsed
          : Math.max(0.2 * typical, typical - elapsed);
      uncertain = elapsed > 1.5 * typical;
    }
  }
  return {
    estimatedAt,
    peopleAhead,
    waitSeconds: remaining + peopleAhead * (typical + delay),
    basis:
      local.length || global.length >= 5
        ? "Based on recent services"
        : "Initial estimate",
    uncertain,
  };
}
export const history = (key: string) =>
  get<History>(key)
    .then((row) => row?.samples ?? [])
    .catch(() => []);
export async function estimate(
  s: Service,
  c: Counter,
  ahead = c.waitingCount,
  shared?: Observation[],
) {
  const [local, global, slot] = await Promise.all([
    history(counterStats(c.counterId)),
    shared ?? history(serviceStats(s.serviceId)),
    c.currentTicketId ? get<Ticket>(ticketKey(c.currentTicketId)) : undefined,
  ]);
  const available =
    !!c.assignedStaffSub &&
    !c.suspended &&
    ["PAUSED", "OPEN"].includes(s.status) &&
    ["PAUSED", "OPEN"].includes(c.status) &&
    (!c.currentTicketId ||
      (!!slot &&
        slot.serviceId === s.serviceId &&
        slot.counterId === c.counterId &&
        slot.ticketId === c.currentTicketId));
  return calculate(
    s.defaultServiceSeconds,
    local,
    global,
    ahead,
    slot,
    available,
  );
}
