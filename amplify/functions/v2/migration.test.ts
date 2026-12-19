import { test, expect } from "vitest";
import { migration, reconcile, type Inventory } from "./migration";
const old: Inventory = {
  queues: [
    {
      queueId: "old",
      status: "PAUSED",
      name: "Deposits",
      version: 7,
      lastNumber: 43,
    },
  ],
  tickets: [
    {
      queueId: "old",
      recordKey: "TICKET#id",
      number: 42,
      status: "COMPLETED",
      ownerSub: "private",
    },
  ],
  waiting: [],
};
test("two migrations preserve sequence, history and random public mapping without guest ownership", () => {
  const { report, batches } = migration(old);
  expect(report.blockers).toEqual([]);
  expect(batches).toHaveLength(1);
  const added = batches[0].slice(1).map((w) => w.Put!.Item!);
  expect(JSON.stringify(added)).not.toMatch(/private|GUEST#/);
  const after = { ...old, tickets: [...old.tickets, ...added] };
  expect(migration(after)).toEqual({ report, batches: [] });
  expect(reconcile(after)).toEqual([]);
  expect(
    added.find((row) => row.recordKey.startsWith("COUNTER#"))?.data,
  ).toMatchObject({ lastNumber: 43, status: "PAUSED" });
});
test.each([
  { waiting: [{ queueId: "old" }] },
  { tickets: [{ queueId: "old", recordKey: "ACTIVE#x" }] },
  { queues: [{ ...old.queues[0], currentTicketId: "x" }] },
  { queues: [{ ...old.queues[0], lastNumber: 2 }] },
])("blocks unsafe migration %j", (change) => {
  const result = migration({ ...old, ...change });
  expect(result.report.blockers.length).toBeGreaterThan(0);
  expect(result.batches).toEqual([]);
});
