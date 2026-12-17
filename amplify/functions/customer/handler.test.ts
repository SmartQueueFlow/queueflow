import { GetCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { activeKey, latestKey, queueKey, ticketKey, waitingKey } from "../../storage/keys";
import { handler as staff } from "../staff/handler";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/lib-dynamodb", async (original) => ({
  ...(await original<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

beforeEach(() => {
  send.mockReset();
  vi.stubEnv("QUEUE_ALLOWED_ORIGIN", "http://localhost:5173");
  vi.stubEnv("QUEUE_TABLE", "queues");
  vi.stubEnv("TICKET_TABLE", "tickets");
  vi.stubEnv("WAITING_TABLE", "waiting");
});

afterEach(() => vi.unstubAllEnvs());

const key = ticketKey("q1", "t1");
const active = activeKey("q1", "alice");
const latest = latestKey("q1", "alice");
const fifo = waitingKey("q1", 1);
const customer = { authorizer: { claims: { sub: "alice" } } };

function cancel(sub = "alice", ticketId = "t1", id = "q1") {
  return handler({
    httpMethod: "POST",
    resource: "/queues/{id}/tickets/{ticketId}/cancel",
    pathParameters: { id, ticketId },
    requestContext: { authorizer: { claims: { sub } } },
    body: JSON.stringify({ sub: "alice", ownerSub: "alice", number: 99 }),
  });
}

function callNext() {
  return staff({
    httpMethod: "POST",
    resource: "/queues/{id}/next",
    pathParameters: { id: "q1" },
    requestContext: { authorizer: { claims: { sub: "operator", "cognito:groups": "Staff" } } },
  });
}

function conflict() {
  throw Object.assign(new Error("Conditional write failed"), {
    name: "TransactionCanceledException",
    CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
  });
}

type Row = Record<string, unknown>;

// A single queue shared by the real handlers. Stage changes in a copy so a
// failed condition on either delete rolls back the whole transaction.
function store() {
  let rows = new Map<string, Row>();
  const index = (table: string, row: Row) =>
    JSON.stringify([table, row.queueId, row.recordKey ?? row.ticketNumber]);
  const get = (table: string, row: Row) => rows.get(index(table, row));
  const put = (table: string, row: Row) => rows.set(index(table, row), row);
  const writes: TransactWriteCommand["input"][] = [];
  const beforeWrite = vi.fn();
  put("queues", { ...queueKey("q1"), status: "OPEN", version: 1, lastNumber: 1 });
  put("tickets", { ...key, ticketId: "t1", number: 1, ownerSub: "alice", status: "WAITING" });
  put("tickets", { ...active, ticketId: "t1" });
  put("tickets", { ...latest, ticketId: "t1" });
  put("waiting", { ...fifo, ticketId: "t1" });

  send.mockImplementation(async (command: GetCommand | QueryCommand | TransactWriteCommand) => {
    if (command instanceof GetCommand) {
      const { TableName, Key, ConsistentRead } = command.input;
      if (!ConsistentRead) throw new Error("Expected a consistent read");
      return { Item: structuredClone(get(TableName!, Key!)) };
    }
    if (command instanceof QueryCommand) {
      const first = get("waiting", fifo);
      return { Items: first ? [first] : [] };
    }

    writes.push(command.input);
    await beforeWrite();
    const pending = new Map(rows);
    for (const { Update, Delete, Put } of command.input.TransactItems!) {
      if (Update) {
        const k = index(Update.TableName!, Update.Key!);
        const row = rows.get(k)!;
        const values = Update.ExpressionAttributeValues!;
        if (Update.TableName === "tickets") {
          if (
            row.status !== values[":waiting"] ||
            row.ticketId !== values[":id"] ||
            row.number !== values[":number"] ||
            (":sub" in values && row.ownerSub !== values[":sub"])
          )
            conflict();
          pending.set(k, { ...row, status: values[":cancelled"] ?? values[":called"] });
        } else if (":next" in values) {
          pending.set(k, { ...row, lastNumber: values[":next"], version: values[":nextVersion"] });
        } else {
          if (row.currentTicketId) conflict();
          pending.set(k, {
            ...row,
            currentTicketId: values[":id"],
            version: Number(row.version) + 1,
          });
        }
      } else if (Delete) {
        const k = index(Delete.TableName!, Delete.Key!);
        if (rows.get(k)?.ticketId !== Delete.ExpressionAttributeValues![":id"]) conflict();
        pending.delete(k);
      } else if (Put) {
        const k = index(Put.TableName!, Put.Item!);
        if (Put.ConditionExpression && rows.has(k)) conflict();
        pending.set(k, Put.Item!);
      }
    }
    rows = pending;
    return {};
  });
  return { get, put, writes, beforeWrite };
}

test("cancels only the owned waiting ticket and preserves recovery on a paused queue", async () => {
  const db = store();
  db.put("queues", { ...queueKey("q1"), status: "PAUSED", version: 2, lastNumber: 1 });
  const result = await cancel();
  expect(result.statusCode).toBe(200);
  expect(result.headers?.["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  const body = {
    ticket: { queueId: "q1", ticketId: "t1", number: 1, status: "CANCELLED", ahead: null },
  };
  expect(JSON.parse(result.body)).toEqual(body);
  expect(db.get("tickets", key)?.status).toBe("CANCELLED");
  expect(db.get("waiting", fifo)).toBeUndefined();
  expect(db.get("tickets", active)).toBeUndefined();
  expect(db.get("tickets", latest)?.ticketId).toBe("t1");
  expect(db.writes).toHaveLength(1);
  expect(db.writes[0].TransactItems).toEqual([
    {
      Update: {
        TableName: "tickets",
        Key: key,
        ConditionExpression:
          "ownerSub = :sub AND #status = :waiting AND ticketId = :id AND #number = :number",
        UpdateExpression: "SET #status = :cancelled",
        ExpressionAttributeNames: { "#status": "status", "#number": "number" },
        ExpressionAttributeValues: {
          ":sub": "alice",
          ":waiting": "WAITING",
          ":id": "t1",
          ":number": 1,
          ":cancelled": "CANCELLED",
        },
      },
    },
    ...[
      ["waiting", fifo],
      ["tickets", active],
    ].map(([TableName, Key]) => ({
      Delete: {
        TableName,
        Key,
        ConditionExpression: "ticketId = :id",
        ExpressionAttributeValues: { ":id": "t1" },
      },
    })),
  ]);

  const recovered = await handler({
    httpMethod: "GET",
    resource: "/queues/{id}/tickets/me",
    pathParameters: { id: "q1" },
    requestContext: customer,
  });
  expect(JSON.parse(recovered.body)).toEqual(body);
  const repeated = await cancel();
  expect(repeated.statusCode).toBe(409);
  expect(JSON.parse(repeated.body).code).toBe("CONFLICT");
  expect(db.writes).toHaveLength(1);
});

test("rejects missing identity and invalid paths before any reads", async () => {
  expect((await cancel("")).statusCode).toBe(401);
  expect((await cancel("alice", " ")).statusCode).toBe(400);
  expect((await cancel("alice", "t1", "")).statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();
});

test("a forged owner in the body cannot cancel another customer's ticket", async () => {
  const db = store();
  const result = await cancel("bob");
  expect(result.statusCode).toBe(403);
  expect(JSON.parse(result.body).code).toBe("FORBIDDEN");
  expect(result.body).not.toContain("alice");
  expect(db.writes).toHaveLength(0);
});

test("the transaction rechecks ownership after the initial read", async () => {
  const db = store();
  db.beforeWrite.mockImplementationOnce(() => {
    db.put("tickets", { ...db.get("tickets", key), ownerSub: "bob" });
  });
  expect((await cancel()).statusCode).toBe(409);
  expect(db.get("tickets", key)?.status).toBe("WAITING");
  expect(db.get("waiting", fifo)?.ticketId).toBe("t1");
  expect(db.get("tickets", active)?.ticketId).toBe("t1");
});

test("missing tickets and tickets in a different queue return 404", async () => {
  const db = store();
  expect((await cancel("alice", "missing")).statusCode).toBe(404);
  expect((await cancel("alice", "t1", "q2")).statusCode).toBe(404);
  expect(db.writes).toHaveLength(0);
});

test("a rejoin gets the next number and a stale cancel cannot release its lock", async () => {
  const db = store();
  expect((await cancel()).statusCode).toBe(200);
  const joined = await handler({
    httpMethod: "POST",
    resource: "/queues/{id}/tickets",
    pathParameters: { id: "q1" },
    requestContext: customer,
  });
  expect(joined.statusCode).toBe(200);
  const { ticket } = JSON.parse(joined.body);
  expect(ticket).toMatchObject({ number: 2, status: "WAITING" });
  expect(ticket.ticketId).not.toBe("t1");
  expect((await cancel()).statusCode).toBe(409);
  expect(db.get("tickets", active)?.ticketId).toBe(ticket.ticketId);
  expect(db.get("tickets", latest)?.ticketId).toBe(ticket.ticketId);
  expect(db.get("waiting", waitingKey("q1", 2))?.ticketId).toBe(ticket.ticketId);
});

test.each(["lock", "FIFO"])("a changed %s prevents partial cancellation", async (changed) => {
  const db = store();
  db.beforeWrite.mockImplementationOnce(() => {
    if (changed === "lock") db.put("tickets", { ...active, ticketId: "other" });
    else db.put("waiting", { ...fifo, ticketId: "other" });
  });
  expect((await cancel()).statusCode).toBe(409);
  expect(db.get("tickets", key)?.status).toBe("WAITING");
  expect(db.get("tickets", active)?.ticketId).toBe(changed === "lock" ? "other" : "t1");
  expect(db.get("waiting", fifo)?.ticketId).toBe(changed === "FIFO" ? "other" : "t1");
});

test.each(["call", "cancel"])(
  "%s wins when it commits between the other action's read and write",
  async (winner) => {
    const db = store();
    const callWins = winner === "call";
    let winningStatus: number | undefined;
    db.beforeWrite.mockImplementationOnce(async () => {
      const result = await (callWins ? callNext() : cancel());
      winningStatus = result.statusCode;
    });
    const losingResult = await (callWins ? cancel() : callNext());
    expect(winningStatus).toBe(200);
    expect(losingResult.statusCode).toBe(409);
    expect(db.writes).toHaveLength(2);
    expect(db.get("tickets", key)?.status).toBe(callWins ? "CALLED" : "CANCELLED");
    expect(db.get("queues", queueKey("q1"))?.currentTicketId).toBe(callWins ? "t1" : undefined);
    expect(db.get("tickets", active)?.ticketId).toBe(callWins ? "t1" : undefined);
    expect(db.get("tickets", latest)?.ticketId).toBe("t1");
    expect(db.get("waiting", fifo)).toBeUndefined();
  },
);

test("unrelated storage failures remain internal errors", async () => {
  const db = store();
  db.beforeWrite.mockImplementationOnce(() => {
    throw new Error("internal detail");
  });
  const result = await cancel();
  expect(result.statusCode).toBe(500);
  expect(result.body).not.toContain("internal detail");
});
