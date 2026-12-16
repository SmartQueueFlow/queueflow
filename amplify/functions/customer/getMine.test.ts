import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  activeKey,
  latestKey,
  queueKey,
  ticketKey,
  waitingKey,
  type TicketRecord,
} from "../../storage/keys";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/lib-dynamodb", async (original) => ({
  ...(await original<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

const ticket: TicketRecord = {
  ...ticketKey("q1", "t12"),
  ticketId: "t12",
  ownerSub: "alice",
  number: 12,
  status: "WAITING",
};
const active = { ...activeKey("q1", "alice"), ticketId: "t12" };
const latest = { ...latestKey("q1", "alice"), ticketId: "t12" };

function getMine(sub = "alice", id = "q1") {
  return handler({
    httpMethod: "GET",
    resource: "/queues/{id}/tickets/me",
    pathParameters: { id },
    requestContext: { authorizer: { claims: { sub } } },
    body: JSON.stringify({ sub: "alice", ticketId: "t12" }),
  });
}

function store(
  rows: (typeof active | TicketRecord)[],
  waiting: ReturnType<typeof waitingKey>[] = [],
) {
  const queries: QueryCommand["input"][] = [];
  send.mockImplementation(async (command: GetCommand | QueryCommand) => {
    if (!command.input.ConsistentRead) throw new Error("Expected a consistent read");
    if (command instanceof GetCommand) {
      const { TableName, Key } = command.input;
      if (TableName === "queues") {
        return {
          Item: Key?.queueId === "q1" ? { ...queueKey("q1"), status: "PAUSED" } : undefined,
        };
      }
      if (TableName !== "tickets") throw new Error("Unexpected table");
      return {
        Item: rows.find((row) => row.queueId === Key?.queueId && row.recordKey === Key?.recordKey),
      };
    }

    // Use small pages so a missing or repeated cursor is observable.
    const input = command.input;
    queries.push(input);
    if (queries.length > waiting.length + 1) throw new Error("Repeated page");
    const values = input.ExpressionAttributeValues!;
    const start = Number(input.ExclusiveStartKey?.ticketNumber ?? 0);
    const earlier = waiting.filter(
      ({ queueId, ticketNumber }) =>
        queueId === values[":queueId"] && ticketNumber > start && ticketNumber < values[":number"],
    );
    return {
      Count: Math.min(2, earlier.length),
      LastEvaluatedKey: earlier.length > 2 ? earlier[1] : undefined,
    };
  });
  return queries;
}

beforeEach(() => {
  vi.stubEnv("QUEUE_TABLE", "queues");
  vi.stubEnv("TICKET_TABLE", "tickets");
  vi.stubEnv("WAITING_TABLE", "waiting");
  send.mockReset();
});

afterEach(() => vi.unstubAllEnvs());

test("requires a verified sub and a queue ID before reading storage", async () => {
  expect((await getMine("")).statusCode).toBe(401);
  expect((await getMine("alice", " ")).statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();
});

test("distinguishes a missing queue from a customer who has never joined", async () => {
  store([]);
  const missing = await getMine("alice", "missing");
  expect(missing.statusCode).toBe(404);
  expect(JSON.parse(missing.body).code).toBe("NOT_FOUND");
  const empty = await getMine();
  expect(empty.statusCode).toBe(200);
  expect(JSON.parse(empty.body)).toEqual({ ticket: null });
});

test("a forged body cannot recover a different customer's ticket", async () => {
  const queries = store([active, latest, ticket]);
  const result = await getMine("bob");
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({ ticket: null });
  expect(queries).toHaveLength(0);
});

test.each([active, latest])("checks ownership behind $recordKey", async (pointer) => {
  const queries = store([pointer, { ...ticket, ownerSub: "bob" }]);
  const result = await getMine();
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({ ticket: null });
  expect(queries).toHaveLength(0);
});

test("counts earlier waiting entries across pages, skipping cancellations and other queues", async () => {
  const waiting = [2, 4, 7, 9, 11, 12, 13].map((number) => waitingKey("q1", number));
  const queries = store([active, ticket], [waitingKey("q2", 1), ...waiting]);
  const result = await getMine();
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({
    ticket: { ticketId: "t12", queueId: "q1", number: 12, status: "WAITING", ahead: 5 },
  });
  expect(queries.map((q) => q.ExclusiveStartKey)).toEqual([
    undefined,
    waitingKey("q1", 4),
    waitingKey("q1", 9),
  ]);
  for (const query of queries) {
    expect(query).toMatchObject({
      TableName: "waiting",
      Select: "COUNT",
      KeyConditionExpression: "queueId = :queueId AND ticketNumber < :number",
      ExpressionAttributeValues: { ":queueId": "q1", ":number": 12 },
    });
    expect(query.Limit).toBeUndefined();
  }
});

test("reports zero when no earlier tickets are still waiting", async () => {
  store([active, ticket], [waitingKey("q1", 12)]);
  const result = await getMine();
  expect(JSON.parse(result.body).ticket.ahead).toBe(0);
});

test("recovers the latest ticket if the active pointer became stale during the read", async () => {
  const queries = store([
    active,
    { ...ticket, status: "COMPLETED" },
    { ...latest, ticketId: "t15" },
    { ...ticket, ...ticketKey("q1", "t15"), ticketId: "t15", number: 15, status: "CANCELLED" },
  ]);
  const result = await getMine();
  expect(JSON.parse(result.body)).toEqual({
    ticket: { ticketId: "t15", queueId: "q1", number: 15, status: "CANCELLED", ahead: null },
  });
  expect(queries).toHaveLength(0);
});

test("prefers the active called ticket and omits position and private fields", async () => {
  const queries = store([active, { ...ticket, status: "CALLED" }, { ...latest, ticketId: "old" }]);
  const result = await getMine();
  expect(JSON.parse(result.body)).toEqual({
    ticket: { ticketId: "t12", queueId: "q1", number: 12, status: "CALLED", ahead: null },
  });
  expect(queries).toHaveLength(0);
});

test.each(["CANCELLED", "COMPLETED"] as const)(
  "recovers the latest %s ticket after release",
  async (status) => {
    const queries = store([latest, { ...ticket, status }]);
    const result = await getMine();
    expect(JSON.parse(result.body)).toEqual({
      ticket: { ticketId: "t12", queueId: "q1", number: 12, status, ahead: null },
    });
    expect(queries).toHaveLength(0);
  },
);
