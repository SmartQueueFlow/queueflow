import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { activeKey, latestKey, queueKey, ticketKey, waitingKey } from "../../storage/keys";
import { handler as customer } from "../customer/handler";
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

const queue = queueKey("q1");
const ticket = ticketKey("q1", "t7");
const active = activeKey("q1", "alice");
const latest = latestKey("q1", "alice");

function complete(id = "q1", ticketId = "t7", groups = "Staff") {
  return handler({
    httpMethod: "POST",
    resource: "/queues/{id}/tickets/{ticketId}/complete",
    pathParameters: { id, ticketId },
    requestContext: { authorizer: { claims: { sub: "operator", "cognito:groups": groups } } },
    body: JSON.stringify({ role: "Staff", ownerSub: "forged", ticketId: "other" }),
  });
}

function conflict() {
  throw Object.assign(new Error("Conditional write failed"), {
    name: "TransactionCanceledException",
    CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
  });
}

type Row = Record<string, unknown>;

// Both handlers see the same rows. Publish changes only after all conditions pass.
function store() {
  const rows = new Map<string, Row>();
  const index = (table: string, key: Row) =>
    JSON.stringify([table, key.queueId, key.recordKey ?? key.ticketNumber]);
  const get = (table: string, key: Row) => rows.get(index(table, key));
  const put = (table: string, row: Row) => rows.set(index(table, row), row);
  put("queues", { ...queue, status: "OPEN", version: 12, lastNumber: 9, currentTicketId: "t7" });
  put("tickets", { ...ticket, ticketId: "t7", status: "CALLED", ownerSub: "alice", number: 7 });
  put("tickets", { ...active, ticketId: "t7" });
  put("tickets", { ...latest, ticketId: "t7" });

  const writes: TransactWriteCommand["input"][] = [];
  const beforeWrite = vi.fn();
  send.mockImplementation(async (command: GetCommand | TransactWriteCommand) => {
    if (command instanceof GetCommand) {
      const { TableName, Key } = command.input;
      return { Item: structuredClone(get(TableName!, Key!)) };
    }
    writes.push(command.input);
    beforeWrite();
    const [first, ...rest] = command.input.TransactItems!;
    const slot = first.Update!;
    const current = get(slot.TableName!, slot.Key!)!;
    const values = slot.ExpressionAttributeValues!;
    if (":next" in values) {
      // The existing customer join must be able to acquire a new lock.
      const puts = rest.map((action) => action.Put!);
      if (puts.some((p) => p.ConditionExpression && get(p.TableName!, p.Item!))) conflict();
      put("queues", { ...current, lastNumber: values[":next"], version: values[":nextVersion"] });
      for (const p of puts) put(p.TableName!, p.Item!);
      return {};
    }

    const change = rest[0].Update!;
    const item = get(change.TableName!, change.Key!)!;
    const expected = change.ExpressionAttributeValues!;
    const release = rest[1].Delete!;
    const lock = get(release.TableName!, release.Key!);
    if (
      current?.currentTicketId !== values[":id"] ||
      item?.status !== expected[":called"] || item.ticketId !== expected[":id"] ||
      item.ownerSub !== expected[":owner"] || item.number !== expected[":number"] ||
      lock?.ticketId !== release.ExpressionAttributeValues![":id"]
    ) conflict();
    delete current.currentTicketId;
    current.version = Number(current.version) + 1;
    item.status = expected[":completed"];
    rows.delete(index(release.TableName!, release.Key!));
    return {};
  });
  return { get, put, writes, beforeWrite };
}

test("completes the current ticket on a paused queue and preserves recovery", async () => {
  const db = store();
  db.get("queues", queue)!.status = "PAUSED";
  const result = await complete();
  const body = { ticket: { queueId: "q1", ticketId: "t7", number: 7, status: "COMPLETED", ahead: null } };
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual(body);
  expect(db.get("queues", queue)).toEqual({ ...queue, status: "PAUSED", version: 13, lastNumber: 9 });
  expect(db.get("tickets", ticket)?.status).toBe("COMPLETED");
  expect(db.get("tickets", active)).toBeUndefined();
  expect(db.get("tickets", latest)?.ticketId).toBe("t7");
  expect(db.writes).toHaveLength(1);
  expect(db.writes[0].TransactItems).toMatchObject([
    { Update: {
      TableName: "queues", Key: queue, ConditionExpression: "currentTicketId = :id",
      UpdateExpression: "REMOVE currentTicketId ADD #version :one",
      ExpressionAttributeNames: { "#version": "version" },
      ExpressionAttributeValues: { ":id": "t7", ":one": 1 },
    } },
    { Update: {
      TableName: "tickets", Key: ticket,
      ConditionExpression: "#status = :called AND ticketId = :id AND ownerSub = :owner AND #number = :number",
      UpdateExpression: "SET #status = :completed",
      ExpressionAttributeNames: { "#status": "status", "#number": "number" },
    } },
    { Delete: { TableName: "tickets", Key: active, ConditionExpression: "ticketId = :id" } },
  ]);

  const recovered = await customer({
    httpMethod: "GET", resource: "/queues/{id}/tickets/me", pathParameters: { id: "q1" },
    requestContext: { authorizer: { claims: { sub: "alice" } } },
  });
  expect(JSON.parse(recovered.body)).toEqual(body);
});

test("the customer can join again and a repeated completion cannot release the new lock", async () => {
  const db = store();
  expect((await complete()).statusCode).toBe(200);
  expect((await complete()).statusCode).toBe(409);
  const joined = await customer({
    httpMethod: "POST", resource: "/queues/{id}/tickets", pathParameters: { id: "q1" },
    requestContext: { authorizer: { claims: { sub: "alice" } } },
  });
  expect(joined.statusCode).toBe(200);
  const next = JSON.parse(joined.body).ticket;
  expect(next).toMatchObject({ number: 10, status: "WAITING" });
  expect(next.ticketId).not.toBe("t7");
  expect((await complete()).statusCode).toBe(409);
  expect(db.get("tickets", active)?.ticketId).toBe(next.ticketId);
  expect(db.get("tickets", latest)?.ticketId).toBe(next.ticketId);
  expect(db.get("waiting", waitingKey("q1", 10))?.ticketId).toBe(next.ticketId);
  expect(db.writes).toHaveLength(2);
});

test.each(["slot", "lock", "status"])("a stale %s at commit prevents all three writes", async (field) => {
  const db = store();
  db.beforeWrite.mockImplementationOnce(() => {
    if (field === "slot") db.get("queues", queue)!.currentTicketId = "new";
    if (field === "lock") db.get("tickets", active)!.ticketId = "new";
    if (field === "status") db.get("tickets", ticket)!.status = "WAITING";
  });
  const result = await complete();
  expect(result.statusCode).toBe(409);
  expect(JSON.parse(result.body).code).toBe("CONFLICT");
  expect(db.get("queues", queue)).toMatchObject({
    currentTicketId: field === "slot" ? "new" : "t7", version: 12,
  });
  expect(db.get("tickets", ticket)?.status).toBe(field === "status" ? "WAITING" : "CALLED");
  expect(db.get("tickets", active)?.ticketId).toBe(field === "lock" ? "new" : "t7");
  expect(db.get("tickets", latest)?.ticketId).toBe("t7");
});

test("a ticket from another queue cannot be completed", async () => {
  const db = store();
  db.put("queues", { ...queueKey("q2"), currentTicketId: "other" });
  const result = await complete("q2");
  expect(result.statusCode).toBe(404);
  expect(JSON.parse(result.body).code).toBe("NOT_FOUND");
  expect(db.writes).toHaveLength(0);
  expect(db.get("queues", queue)?.currentTicketId).toBe("t7");
  expect(db.get("queues", queueKey("q2"))?.currentTicketId).toBe("other");
});

test("two operators racing to complete the same ticket free the slot only once", async () => {
  const db = store();
  const results = await Promise.all([complete(), complete()]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(db.writes).toHaveLength(2);
  expect(db.get("queues", queue)).toEqual({ ...queue, status: "OPEN", version: 13, lastNumber: 9 });
  expect(db.get("tickets", ticket)?.status).toBe("COMPLETED");
  expect(db.get("tickets", active)).toBeUndefined();
  expect(db.get("tickets", latest)?.ticketId).toBe("t7");
});

test("a transaction validation failure stays an internal error", async () => {
  const db = store();
  db.beforeWrite.mockImplementationOnce(() => {
    throw Object.assign(new Error("private detail"), {
      name: "TransactionCanceledException", CancellationReasons: [{ Code: "ValidationError" }],
    });
  });
  const result = await complete();
  expect(result.statusCode).toBe(500);
  expect(result.body).not.toContain("private detail");
  expect(db.get("queues", queue)?.currentTicketId).toBe("t7");
});

test("rejects customers and incomplete paths before storage access", async () => {
  expect((await complete("q1", "t7", "Customers")).statusCode).toBe(403);
  expect((await complete(" ", "t7")).statusCode).toBe(400);
  expect((await complete("q1", " ")).statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();
});
