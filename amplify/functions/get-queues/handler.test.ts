import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { PutCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/client-dynamodb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-dynamodb")>()),
  DynamoDBClient: class {},
}));
vi.mock("@aws-sdk/lib-dynamodb", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send }) },
}));

beforeEach(() => {
  send.mockReset();
  vi.stubEnv("QUEUE_ALLOWED_ORIGIN", "http://localhost:5173");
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

function patch(body: string, claims: Record<string, string> = staff, id = "q1") {
  return handler({
    httpMethod: "PATCH",
    resource: "/queues/{id}",
    pathParameters: { id },
    requestContext: { authorizer: { claims } },
    body,
  });
}

test.each(["PAUSED", "OPEN"] as const)(
  "PATCH /queues/{id} sets %s without touching the sequence or current ticket",
  async (status) => {
    const queue = { queueId: "q1", name: "Reception", status, lastNumber: 42, version: 9, currentTicketId: "t7" };
    send.mockResolvedValueOnce({ Attributes: queue });
    const response = await patch(JSON.stringify({
      status, queueId: "other", name: "Changed", lastNumber: 0, version: 0, currentTicketId: null,
    }));

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ queue: { id: "q1", name: "Reception", status } });
    expect(send).toHaveBeenCalledTimes(1);
    const [update] = send.mock.calls[0];
    expect(update).toBeInstanceOf(UpdateCommand);
    expect(update.input).toEqual({
      TableName: "test-queues",
      Key: { queueId: "q1" },
      ConditionExpression: "attribute_exists(queueId) AND #status = :previous",
      UpdateExpression: "SET #status = :status ADD #version :one",
      ExpressionAttributeNames: { "#status": "status", "#version": "version" },
      ExpressionAttributeValues: {
        ":previous": status === "PAUSED" ? "OPEN" : "PAUSED",
        ":status": status,
        ":one": 1,
      },
      ReturnValues: "ALL_NEW",
      ReturnValuesOnConditionCheckFailure: "ALL_OLD",
    });
  },
);

test.each(["PAUSED", "OPEN"])(
  "repeating %s returns the same summary without a second version change",
  async (status) => {
    const queue = { id: "q1", name: "Reception", status };
    send.mockResolvedValueOnce({
      Attributes: { queueId: "q1", name: "Reception", status, version: 2 },
    }).mockRejectedValueOnce(new ConditionalCheckFailedException({
      $metadata: {},
      message: "Status unchanged",
      Item: {
        queueId: { S: "q1" }, name: { S: "Reception" }, status: { S: status },
        version: { N: "2" }, lastNumber: { N: "15" }, currentTicketId: { S: "t8" },
      },
    }));
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await patch(JSON.stringify({ status }));
      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ queue });
    }
    expect(send).toHaveBeenCalledTimes(2);
  },
);

test("PATCH /queues/{id} returns 404 when the queue does not exist", async () => {
  send.mockRejectedValueOnce(new ConditionalCheckFailedException({
    $metadata: {}, message: "Missing queue",
  }));
  const response = await patch('{"status":"OPEN"}');
  expect(response.statusCode).toBe(404);
  expect(JSON.parse(response.body).code).toBe("NOT_FOUND");
  expect(send).toHaveBeenCalledTimes(1);
});

test.each(["{", "{}", "null", '{"status":1}', '{"status":"paused"}', '{"status":"CLOSED"}'])(
  "PATCH /queues/{id} rejects invalid input %s before writing",
  async (body) => {
    const response = await patch(body);
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).code).toBe("INVALID_REQUEST");
    expect(send).not.toHaveBeenCalled();
  },
);

test("PATCH /queues/{id} rejects a customer with a forged role before writing", async () => {
  const response = await patch('{"status":"PAUSED","role":"Staff"}', customer);
  expect(response.statusCode).toBe(403);
  expect(JSON.parse(response.body).code).toBe("FORBIDDEN");
  expect(send).not.toHaveBeenCalled();
});

test("PATCH /queues/{id} requires the queue ID in the path", async () => {
  const response = await patch('{"status":"OPEN","queueId":"q1"}', staff, " ");
  expect(response.statusCode).toBe(400);
  expect(send).not.toHaveBeenCalled();
});

test("PATCH /queues/{id} does not mistake a failed write for a missing queue", async () => {
  send.mockRejectedValueOnce(new Error("internal detail"));
  const response = await patch('{"status":"OPEN"}');
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain("internal detail");
});
