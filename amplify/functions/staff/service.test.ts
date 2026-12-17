import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { queueKey, ticketKey, waitingKey } from "../../storage/keys";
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

function service(groups = "Staff") {
  return handler({
    httpMethod: "GET",
    resource: "/queues/{id}/service",
    pathParameters: { id: "q1" },
    requestContext: { authorizer: { claims: { sub: "caller", "cognito:groups": groups } } },
    body: JSON.stringify({ role: "Staff", queueId: "q2", ticketId: "forged" }),
  });
}

const idle = { ...queueKey("q1"), status: "OPEN", lastNumber: 99 };
const busy = { ...idle, status: "PAUSED", currentTicketId: "t7" };
const called = {
  ...ticketKey("q1", "t7"), ticketId: "t7", number: 7, status: "CALLED", ownerSub: "private",
};

test("an empty queue has no current ticket and needs no ticket read", async () => {
  send.mockResolvedValueOnce({ Item: idle }).mockResolvedValueOnce({ Count: 0 });
  const result = await service();
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({ current: null, waitingCount: 0 });
  expect(send).toHaveBeenCalledTimes(2);
  const [[queue], [count]] = send.mock.calls;
  expect(queue).toBeInstanceOf(GetCommand);
  expect(queue.input).toMatchObject({ TableName: "queues", Key: queueKey("q1"), ConsistentRead: true });
  expect(count).toBeInstanceOf(QueryCommand);
});

test("a busy paused queue exposes only the public called ticket and waiting count", async () => {
  send.mockResolvedValueOnce({ Item: busy })
    .mockResolvedValueOnce({ Item: called })
    .mockResolvedValueOnce({ Count: 2 });
  const result = await service();
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({
    current: { queueId: "q1", ticketId: "t7", number: 7, status: "CALLED", ahead: null },
    waitingCount: 2,
  });
  const [ticket] = send.mock.calls[1];
  expect(ticket).toBeInstanceOf(GetCommand);
  expect(ticket.input).toMatchObject({
    TableName: "tickets", Key: ticketKey("q1", "t7"), ConsistentRead: true,
  });
});

test("counts all FIFO pages for one queue even when an intermediate page is empty", async () => {
  const first = waitingKey("q1", 12);
  const second = waitingKey("q1", 30);
  send.mockResolvedValueOnce({ Item: idle })
    .mockResolvedValueOnce({ Count: 4, LastEvaluatedKey: first })
    .mockResolvedValueOnce({ Count: 0, LastEvaluatedKey: second })
    .mockResolvedValueOnce({ Count: 3, LastEvaluatedKey: {} });
  const result = await service();
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({ current: null, waitingCount: 7 });
  expect(send).toHaveBeenCalledTimes(4);
  for (const [index, cursor] of [undefined, first, second].entries()) {
    const [page] = send.mock.calls[index + 1];
    expect(page).toBeInstanceOf(QueryCommand);
    expect(page.input).toMatchObject({
      TableName: "waiting",
      KeyConditionExpression: "queueId = :queueId",
      ExpressionAttributeValues: { ":queueId": "q1" },
      ConsistentRead: true,
      Select: "COUNT",
    });
    expect(page.input.ExclusiveStartKey).toEqual(cursor);
    expect(page.input.Limit).toBeUndefined();
    expect(page.input.IndexName).toBeUndefined();
  }
});

test("does not display a ticket completed between reads", async () => {
  send.mockResolvedValueOnce({ Item: busy })
    .mockResolvedValueOnce({ Item: { ...called, status: "COMPLETED" } })
    .mockResolvedValueOnce({ Count: 1 });
  const result = await service();
  expect(JSON.parse(result.body)).toEqual({ current: null, waitingCount: 1 });
});

test("a missing queue returns 404 before any ticket or FIFO lookup", async () => {
  send.mockResolvedValueOnce({});
  const result = await service();
  expect(result.statusCode).toBe(404);
  expect(JSON.parse(result.body).code).toBe("NOT_FOUND");
  expect(send).toHaveBeenCalledTimes(1);
});

test("a customer with a forged Staff role gets 403 before any reads", async () => {
  const result = await service("Customer");
  expect(result.statusCode).toBe(403);
  expect(JSON.parse(result.body).code).toBe("FORBIDDEN");
  expect(send).not.toHaveBeenCalled();
});
