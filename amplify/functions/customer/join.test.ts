import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { activeKey, latestKey, queueKey, ticketKey, waitingKey } from "../../storage/keys";
import { handler } from "./handler";

const mock = vi.hoisted(() => ({ send: vi.fn(), sequence: 0 }));
vi.mock("node:crypto", async (original) => ({
  ...(await original<typeof import("node:crypto")>()),
  randomUUID: () => `ticket-${++mock.sequence}`,
}));
vi.mock("@aws-sdk/lib-dynamodb", async (original) => ({
  ...(await original<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send: mock.send }) },
}));

const queue = { ...queueKey("q1"), name: "Reception", status: "OPEN", version: 0, lastNumber: 0 };
type Row = Record<string, unknown>;

// Model the three tables using the actual command inputs. Reads take snapshots,
// and a transaction checks every condition before publishing any of its writes.
function store() {
  const rows = new Map<string, Row>();
  const key = (table: string, row: Row) =>
    JSON.stringify([table, row.queueId, row.recordKey ?? row.ticketNumber]);
  const get = (table: string, row: Row) => rows.get(key(table, row));
  const put = (table: string, row: Row) => rows.set(key(table, row), row);
  const writes: TransactWriteCommand["input"][] = [];
  const beforeWrite = vi.fn();
  const afterWrite = vi.fn();

  mock.send.mockImplementation(async (command: GetCommand | TransactWriteCommand) => {
    if (command instanceof GetCommand) {
      const { TableName, Key, ConsistentRead } = command.input;
      if (!ConsistentRead) throw new Error("Expected a consistent read");
      return { Item: structuredClone(get(TableName!, Key!)) };
    }

    writes.push(command.input);
    beforeWrite();
    const [update, ...puts] = command.input.TransactItems!;
    const { TableName, Key, ExpressionAttributeValues } = update.Update!;
    const values = ExpressionAttributeValues!;
    const current = get(TableName!, Key!);
    if (
      !current ||
      current.status !== values[":open"] ||
      current.version !== values[":version"] ||
      current.lastNumber !== values[":last"] ||
      puts.some(({ Put }) => Put!.ConditionExpression && get(Put!.TableName!, Put!.Item!))
    ) {
      throw Object.assign(new Error("Write conflict"), {
        name: "TransactionCanceledException",
        CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
      });
    }
    put(TableName!, { ...current, lastNumber: values[":next"], version: values[":nextVersion"] });
    for (const { Put } of puts) put(Put!.TableName!, Put!.Item!);
    afterWrite();
    return {};
  });
  put("queues", queue);
  return { rows, get, put, writes, beforeWrite, afterWrite };
}

function join(sub = "alice", id = "q1") {
  return handler({
    httpMethod: "POST",
    resource: "/queues/{id}/tickets",
    pathParameters: { id },
    requestContext: { authorizer: { claims: { sub } } },
    body: JSON.stringify({ sub: "forged", ownerSub: "forged", number: 99 }),
  });
}

beforeEach(() => {
  vi.stubEnv("QUEUE_TABLE", "queues");
  vi.stubEnv("TICKET_TABLE", "tickets");
  vi.stubEnv("WAITING_TABLE", "waiting");
  mock.sequence = 0;
  mock.send.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

test("an authenticated join commits the five T03 writes and returns only the public ticket", async () => {
  const db = store();
  db.put("queues", { ...queue, version: 12, lastNumber: 7, currentTicketId: "busy" });
  db.put("tickets", { ...latestKey("q1", "alice"), ticketId: "old" });
  const response = await join();
  expect(response.statusCode).toBe(200);
  const ticketId = "ticket-1";
  expect(JSON.parse(response.body)).toEqual({
    ticket: { ticketId, queueId: "q1", number: 8, status: "WAITING", ahead: null },
  });
  expect(db.get("queues", queue)).toEqual({
    ...queue,
    version: 13,
    lastNumber: 8,
    currentTicketId: "busy",
  });
  const key = ticketKey("q1", ticketId);
  expect(db.get("tickets", key)).toEqual({
    ...key,
    ticketId,
    ownerSub: "alice",
    number: 8,
    status: "WAITING",
  });
  for (const pointer of [activeKey("q1", "alice"), latestKey("q1", "alice")]) {
    expect(db.get("tickets", pointer)).toEqual({ ...pointer, ticketId });
  }
  expect(db.get("waiting", waitingKey("q1", 8))).toEqual({ ...waitingKey("q1", 8), ticketId });
  expect(db.writes).toHaveLength(1);
  expect(db.writes[0].TransactItems).toMatchObject([
    {
      Update: {
        ConditionExpression:
          "attribute_exists(queueId) AND #status = :open AND #version = :version AND lastNumber = :last",
        UpdateExpression: "SET lastNumber = :next, #version = :nextVersion",
        ExpressionAttributeNames: { "#status": "status", "#version": "version" },
        ExpressionAttributeValues: { ":open": "OPEN" },
      },
    },
    { Put: { ConditionExpression: "attribute_not_exists(recordKey)" } },
    { Put: { ConditionExpression: "attribute_not_exists(ticketNumber)" } },
    { Put: { ConditionExpression: "attribute_not_exists(recordKey)" } },
    { Put: { TableName: "tickets" } },
  ]);
});

test("simultaneous duplicate joins return one ticket and consume one number", async () => {
  const db = store();
  const [a, b] = await Promise.all([join(), join()]);
  expect(a.statusCode).toBe(200);
  expect(b).toEqual(a);
  expect(db.writes).toHaveLength(2); // Both callers observed the unlocked queue.
  expect(db.get("queues", queue)).toMatchObject({ lastNumber: 1, version: 1 });
  expect(db.rows.size).toBe(5);
});

test("simultaneous distinct users retry with fresh counters and keep separate locks", async () => {
  const db = store();
  const results = await Promise.all([join("alice"), join("bob")]);
  expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
  const tickets = results.map((r) => JSON.parse(r.body).ticket);
  expect(tickets.map((t) => t.number)).toEqual([1, 2]);
  expect(db.writes).toHaveLength(3);
  expect(db.get("queues", queue)).toMatchObject({ lastNumber: 2, version: 2 });
  for (const [i, sub] of ["alice", "bob"].entries()) {
    const { ticketId, number } = tickets[i];
    expect(db.get("tickets", activeKey("q1", sub))?.ticketId).toBe(ticketId);
    expect(db.get("waiting", waitingKey("q1", number))?.ticketId).toBe(ticketId);
  }
});

test("the same caller can hold ticket number one in two different queues", async () => {
  const db = store();
  db.put("queues", { ...queue, queueId: "q2" });
  const results = await Promise.all([join("alice", "q1"), join("alice", "q2")]);
  for (const [i, queueId] of ["q1", "q2"].entries()) {
    const { ticket } = JSON.parse(results[i].body);
    expect(ticket).toMatchObject({ queueId, number: 1 });
    expect(db.get("tickets", activeKey(queueId, "alice"))?.ticketId).toBe(ticket.ticketId);
  }
});

test("rejects missing identity and blank queue IDs before storage access", async () => {
  expect((await join("")).statusCode).toBe(401);
  expect((await join("alice", " ")).statusCode).toBe(400);
  expect(mock.send).not.toHaveBeenCalled();
});

test("a missing queue returns 404 without writes", async () => {
  const db = store();
  const response = await join("alice", "missing");
  expect(response.statusCode).toBe(404);
  expect(JSON.parse(response.body).code).toBe("NOT_FOUND");
  expect(db.writes).toHaveLength(0);
});

test.each([
  ["a paused queue", { status: "PAUSED" }],
  ["a missing counter", { lastNumber: undefined }],
  ["a missing version", { version: undefined }],
] as const)("blocks new joins without writing for %s", async (_, change) => {
  const db = store();
  db.put("queues", { ...queue, ...change });
  const response = await join();
  expect(response.statusCode).toBe(409);
  expect(JSON.parse(response.body).code).toBe("CONFLICT");
  expect(db.writes).toHaveLength(0);
});

test("a pause between the read and commit prevents all five writes", async () => {
  const db = store();
  db.beforeWrite.mockImplementationOnce(() =>
    db.put("queues", { ...queue, status: "PAUSED", version: 1 }),
  );
  expect((await join()).statusCode).toBe(409);
  expect(db.writes).toHaveLength(1);
  expect(db.get("queues", queue)?.lastNumber).toBe(0);
  expect(db.rows.size).toBe(1);
});

test.each(["WAITING", "CALLED"])("returns an existing %s ticket after a pause", async (status) => {
  const db = store();
  db.put("queues", { ...queue, status: "PAUSED" });
  db.put("tickets", { ...activeKey("q1", "alice"), ticketId: "t1" });
  db.put("tickets", {
    ...ticketKey("q1", "t1"),
    ticketId: "t1",
    ownerSub: "alice",
    number: 1,
    status,
  });
  const response = await join();
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body).ticket).toEqual({
    ticketId: "t1",
    queueId: "q1",
    number: 1,
    status,
    ahead: null,
  });
  expect(db.writes).toHaveLength(0);
});

test("never returns or overwrites another owner's ticket through a stale lock", async () => {
  const db = store();
  db.put("tickets", { ...activeKey("q1", "alice"), ticketId: "foreign" });
  db.put("tickets", {
    ...ticketKey("q1", "foreign"),
    ticketId: "foreign",
    ownerSub: "bob",
    number: 1,
    status: "WAITING",
  });
  const response = await join();
  expect(response.statusCode).toBe(409);
  expect(response.body).not.toContain("foreign");
  expect(db.writes).toHaveLength(0);
});

test("recovers a committed ticket after a lost response without reallocating", async () => {
  const db = store();
  db.afterWrite.mockImplementationOnce(() => {
    throw new Error("Timed out");
  });
  expect((await join()).statusCode).toBe(200);
  expect(db.writes).toHaveLength(1);
  expect(db.get("queues", queue)?.lastNumber).toBe(1);
});

test("does not retry a transaction validation failure or expose its details", async () => {
  const db = store();
  db.beforeWrite.mockImplementation(() => {
    throw Object.assign(new Error("internal detail"), {
      name: "TransactionCanceledException",
      CancellationReasons: [{ Code: "ValidationError" }],
    });
  });
  const response = await join();
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain("internal detail");
  expect(db.writes).toHaveLength(1);
  expect(db.rows.size).toBe(1);
});

test("bounds contention and never replaces a conflicting FIFO entry", async () => {
  const db = store();
  db.put("waiting", { ...waitingKey("q1", 1), ticketId: "existing" });
  expect((await join()).statusCode).toBe(409);
  expect(db.writes).toHaveLength(4);
  expect(db.get("waiting", waitingKey("q1", 1))?.ticketId).toBe("existing");
  expect(db.get("queues", queue)?.lastNumber).toBe(0);
  expect(db.rows.size).toBe(2);
});
