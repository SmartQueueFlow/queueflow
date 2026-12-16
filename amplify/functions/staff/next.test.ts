import { GetCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ticketKey, type QueueRecord, type TicketRecord } from "../../storage/keys";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/lib-dynamodb", async (original) => ({
  ...(await original<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

beforeEach(() => {
  send.mockReset();
  vi.stubEnv("QUEUE_TABLE", "queues");
  vi.stubEnv("TICKET_TABLE", "tickets");
  vi.stubEnv("WAITING_TABLE", "waiting");
});
afterEach(() => vi.unstubAllEnvs());

function callNext(sub = "operator", groups = "Staff", id = "q1") {
  return handler({
    httpMethod: "POST",
    resource: "/queues/{id}/next",
    pathParameters: { id },
    requestContext: { authorizer: { claims: { sub, "cognito:groups": groups } } },
    body: JSON.stringify({ role: "Staff", ticketId: "t10" }),
  });
}

function cancelled(code: string) {
  return Object.assign(new Error("internal detail"), {
    name: "TransactionCanceledException",
    CancellationReasons: [{ Code: code }],
  });
}

// Reads return snapshots. Each write checks all three records before changing any.
function store(numbers: number[]) {
  const queue: QueueRecord = {
    queueId: "q1", name: "Reception", status: "OPEN", version: 12, lastNumber: 10,
  };
  const waiting = new Map<number, string>();
  const tickets = new Map<string, TicketRecord>();
  for (const number of numbers) {
    const ticketId = `t${number}`;
    waiting.set(number, ticketId);
    tickets.set(ticketId, {
      ...ticketKey("q1", ticketId), ticketId, number, status: "WAITING", ownerSub: "private",
    });
  }

  const beforeWrite = vi.fn();
  const writes: TransactWriteCommand["input"][] = [];
  send.mockImplementation(async (command: GetCommand | QueryCommand | TransactWriteCommand) => {
    if (command instanceof GetCommand) {
      return { Item: command.input.Key?.queueId === queue.queueId ? { ...queue } : undefined };
    }
    if (command instanceof QueryCommand) {
      const [ticketNumber] = [...waiting.keys()].sort((a, b) => a - b);
      const first = { queueId: "q1", ticketNumber, ticketId: waiting.get(ticketNumber) };
      return { Items: waiting.size ? [first] : [] };
    }

    writes.push(command.input);
    beforeWrite();
    const [slot, change, remove] = command.input.TransactItems!;
    const id = slot.Update!.ExpressionAttributeValues![":id"];
    const ticket = tickets.get(id);
    const number = remove.Delete!.Key!.ticketNumber;
    if (queue.currentTicketId || ticket?.status !== "WAITING" ||
        ticket.number !== number || waiting.get(number) !== id) {
      throw cancelled("ConditionalCheckFailed");
    }
    queue.currentTicketId = id;
    queue.version++;
    ticket.status = change.Update!.ExpressionAttributeValues![":called"];
    waiting.delete(number);
    return {};
  });
  return { queue, waiting, tickets, writes, beforeWrite };
}

test("a paused queue calls number 2 before 10 across cancellation gaps", async () => {
  const db = store([10, 2]);
  db.queue.status = "PAUSED";
  const response = await callNext();
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({
    ticket: { ticketId: "t2", queueId: "q1", number: 2, status: "CALLED", ahead: null },
  });
  expect(db.queue).toMatchObject({ currentTicketId: "t2", status: "PAUSED", version: 13, lastNumber: 10 });
  expect(db.tickets.get("t2")).toMatchObject({ status: "CALLED", ownerSub: "private" });
  expect([...db.waiting]).toEqual([[10, "t10"]]);

  expect(send.mock.calls[0][0].input).toMatchObject({
    TableName: "queues", Key: { queueId: "q1" }, ConsistentRead: true,
  });
  expect(send.mock.calls[1][0].input).toEqual({
    TableName: "waiting", KeyConditionExpression: "queueId = :queueId",
    ExpressionAttributeValues: { ":queueId": "q1" },
    ConsistentRead: true, ScanIndexForward: true, Limit: 1,
  });
  expect(db.writes).toHaveLength(1);
  expect(db.writes[0].TransactItems).toEqual([
    { Update: {
      TableName: "queues", Key: { queueId: "q1" },
      ConditionExpression: "attribute_exists(queueId) AND attribute_not_exists(currentTicketId)",
      UpdateExpression: "SET currentTicketId = :id ADD #version :one",
      ExpressionAttributeNames: { "#version": "version" },
      ExpressionAttributeValues: { ":id": "t2", ":one": 1 },
    } },
    { Update: {
      TableName: "tickets", Key: { queueId: "q1", recordKey: "TICKET#t2" },
      ConditionExpression: "#status = :waiting AND ticketId = :id AND #number = :number",
      UpdateExpression: "SET #status = :called",
      ExpressionAttributeNames: { "#status": "status", "#number": "number" },
      ExpressionAttributeValues: { ":waiting": "WAITING", ":called": "CALLED", ":id": "t2", ":number": 2 },
    } },
    { Delete: {
      TableName: "waiting", Key: { queueId: "q1", ticketNumber: 2 },
      ConditionExpression: "ticketId = :id",
      ExpressionAttributeValues: { ":id": "t2" },
    } },
  ]);
});

test("competing operators can claim only one ticket", async () => {
  const db = store([2, 10]);
  const results = await Promise.all([callNext("alice"), callNext("bob")]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(db.writes).toHaveLength(2);
  expect(db.queue).toMatchObject({ currentTicketId: "t2", version: 13 });
  expect(db.tickets.get("t10")?.status).toBe("WAITING");
  expect([...db.waiting]).toEqual([[10, "t10"]]);
});

test("a cancellation between selection and commit forces a fresh FIFO query", async () => {
  const db = store([2, 3, 10]);
  db.beforeWrite.mockImplementationOnce(() => {
    db.tickets.get("t2")!.status = "CANCELLED";
    db.waiting.delete(2);
  });
  const response = await callNext();
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body).ticket.ticketId).toBe("t3");
  expect(db.tickets.get("t2")?.status).toBe("CANCELLED");
  expect(db.queue).toMatchObject({ currentTicketId: "t3", version: 13 });
  expect([...db.waiting]).toEqual([[10, "t10"]]);
});

test("an empty queue returns 409 without writing", async () => {
  const db = store([]);
  const response = await callNext();
  expect(response.statusCode).toBe(409);
  expect(JSON.parse(response.body)).toEqual({ code: "CONFLICT", message: "No tickets are waiting." });
  expect(db.writes).toHaveLength(0);
});

test("a busy counter keeps its current ticket and waiting entries", async () => {
  const db = store([2]);
  db.queue.currentTicketId = "t1";
  const response = await callNext();
  expect(response.statusCode).toBe(409);
  expect(JSON.parse(response.body).code).toBe("CONFLICT");
  expect(send).toHaveBeenCalledTimes(1);
  expect(db.queue.currentTicketId).toBe("t1");
  expect(db.waiting.get(2)).toBe("t2");
});

test("a missing queue returns 404", async () => {
  const db = store([2]);
  const response = await callNext("alice", "Staff", "missing");
  expect(response.statusCode).toBe(404);
  expect(JSON.parse(response.body).code).toBe("NOT_FOUND");
  expect(db.writes).toHaveLength(0);
});

test("a blank queue ID is rejected before storage access", async () => {
  const response = await callNext("alice", "Staff", " ");
  expect(response.statusCode).toBe(400);
  expect(JSON.parse(response.body).code).toBe("INVALID_REQUEST");
  expect(send).not.toHaveBeenCalled();
});

test("rejects a customer with a forged Staff role before storage access", async () => {
  const response = await callNext("customer", "Customers");
  expect(response.statusCode).toBe(403);
  expect(JSON.parse(response.body).code).toBe("FORBIDDEN");
  expect(send).not.toHaveBeenCalled();
});

test("bounds contention without advancing past a conflicting entry", async () => {
  const db = store([2, 10]);
  db.beforeWrite.mockImplementation(() => { throw cancelled("TransactionConflict"); });
  expect((await callNext()).statusCode).toBe(409);
  expect(db.writes).toHaveLength(4);
  expect(db.queue.currentTicketId).toBeUndefined();
  expect(db.waiting.size).toBe(2);
});

test("an unexpected write failure is not retried or exposed", async () => {
  const db = store([2]);
  db.beforeWrite.mockImplementation(() => { throw cancelled("ValidationError"); });
  const response = await callNext();
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain("internal detail");
  expect(db.writes).toHaveLength(1);
});
