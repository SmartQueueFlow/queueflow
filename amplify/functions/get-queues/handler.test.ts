import { PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/client-dynamodb", () => ({ DynamoDBClient: class {} }));
vi.mock("@aws-sdk/lib-dynamodb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

beforeEach(() => {
  send.mockReset();
  vi.stubEnv("QUEUE_TABLE", "test-queues");
});
afterEach(() => vi.unstubAllEnvs());

const customer = { sub: "customer-1" };
const staff = { sub: "staff-1", "cognito:groups": "Staff" };

function request(httpMethod: string, claims: Record<string, string>, body?: string) {
  return handler({
    httpMethod,
    resource: "/queues",
    requestContext: { authorizer: { claims } },
    body,
  });
}

test("GET /queues rejects a missing sub before reading DynamoDB", async () => {
  const response = await request("GET", { "cognito:groups": "Staff" });
  expect(response.statusCode).toBe(401);
  expect(JSON.parse(response.body)).toMatchObject({ code: "UNAUTHENTICATED" });
  expect(send).not.toHaveBeenCalled();
});

test("GET /queues returns an empty list when the table is empty", async () => {
  send.mockResolvedValueOnce({ Items: [] });
  const response = await request("GET", customer);
  expect(response.statusCode).toBe(200);
  expect(response.headers?.["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  expect(JSON.parse(response.body)).toEqual({ queues: [] });
});

test("GET /queues follows every cursor and exposes only open and paused summaries", async () => {
  send.mockResolvedValueOnce({
    Items: [{ queueId: "q1", name: "Reception", status: "OPEN", lastNumber: 7, version: 8 }],
    LastEvaluatedKey: { queueId: "q1" },
  }).mockResolvedValueOnce({
    Items: [{ queueId: "legacy", name: "Incomplete" }],
    LastEvaluatedKey: { queueId: "legacy" },
  }).mockResolvedValueOnce({
    Items: [{ queueId: "q2", name: "Returns", status: "PAUSED", currentTicketId: "t1" }],
  });
  const response = await request("GET", customer);
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toEqual({
    queues: [
      { id: "q1", name: "Reception", status: "OPEN" },
      { id: "q2", name: "Returns", status: "PAUSED" },
    ],
  });
  expect(send.mock.calls.map(([command]) => command.input.ExclusiveStartKey))
    .toEqual([undefined, { queueId: "q1" }, { queueId: "legacy" }]);
  for (const [command] of send.mock.calls) {
    expect(command).toBeInstanceOf(ScanCommand);
    expect(command.input.TableName).toBe("test-queues");
  }
});

test("GET /queues keeps CORS and the existing error message on a failed scan", async () => {
  send.mockRejectedValueOnce(new Error("internal detail"));
  const response = await request("GET", customer);
  expect(response.statusCode).toBe(500);
  expect(response.headers?.["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  expect(JSON.parse(response.body)).toEqual({ message: "Failed to retrieve queues" });
});

test("POST /queues forbids creation by ordinary users even with a forged Staff role", async () => {
  const response = await request("POST", customer, JSON.stringify({ name: "Desk", role: "Staff" }));
  expect(response.statusCode).toBe(403);
  expect(JSON.parse(response.body).code).toBe("FORBIDDEN");
  expect(send).not.toHaveBeenCalled();
});

test.each([
  undefined, "{", "null", "{}", '{"name":42}', '{"name":""}',
  JSON.stringify({ name: " \t\n " }),
  JSON.stringify({ name: "x".repeat(81) }),
])("POST /queues rejects invalid input %s without writing", async (body) => {
  const response = await request("POST", staff, body);
  expect(response.statusCode).toBe(400);
  expect(JSON.parse(response.body).code).toBe("INVALID_REQUEST");
  expect(send).not.toHaveBeenCalled();
});

test.each(["A", "Reception", "🟢".repeat(80)])(
  "Staff can create a queue with a trimmed name and list it by the same ID (%s)",
  async (name) => {
    send.mockResolvedValueOnce({});
    const response = await request("POST", staff, JSON.stringify({
      name: "  " + name + "  ", id: "forged", queueId: "forged", status: "PAUSED", lastNumber: 10,
    }));
    expect(response.statusCode).toBe(201);
    const { id } = JSON.parse(response.body).queue;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const queue = { id, name, status: "OPEN" };
    expect(JSON.parse(response.body)).toEqual({ queue });
    expect(send).toHaveBeenCalledTimes(1);
    const [put] = send.mock.calls[0];
    expect(put).toBeInstanceOf(PutCommand);
    expect(put.input).toEqual({
      TableName: "test-queues",
      ConditionExpression: "attribute_not_exists(queueId)",
      Item: { queueId: id, name, status: "OPEN", lastNumber: 0, version: 0 },
    });

    send.mockResolvedValueOnce({ Items: [put.input.Item] });
    const listed = await request("GET", customer);
    expect(JSON.parse(listed.body)).toEqual({ queues: [queue] });
  },
);

test("POST /queues never reports success or exposes details after a failed write", async () => {
  send.mockRejectedValueOnce(new Error("internal detail"));
  const response = await request("POST", staff, '{"name":"Reception"}');
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain("internal detail");
});
