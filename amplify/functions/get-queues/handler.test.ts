import { expect, test, vi } from "vitest";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/client-dynamodb", () => ({ DynamoDBClient: class {} }));
vi.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: { from: () => ({ send }) },
  ScanCommand: class {},
}));

const route = { httpMethod: "GET", resource: "/queues" };

test("GET /queues rejects a missing sub before reading DynamoDB", async () => {
  send.mockClear();
  const claims = { "cognito:groups": "Staff" };
  const response = await handler({ ...route, requestContext: { authorizer: { claims } } });
  expect(response.statusCode).toBe(401);
  expect(JSON.parse(response.body)).toMatchObject({ code: "UNAUTHENTICATED" });
  expect(send).not.toHaveBeenCalled();
});

test("GET /queues still lists queues for a signed-in customer", async () => {
  const queues = [{ queueId: "q1", name: "Reception" }];
  send.mockResolvedValueOnce({ Items: queues });
  const claims = { sub: "customer-1" };
  const response = await handler({ ...route, requestContext: { authorizer: { claims } } });
  expect(response.statusCode).toBe(200);
  expect(response.headers?.["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  expect(JSON.parse(response.body)).toEqual({
    message: "Queue Flow backend connected successfully!",
    queues,
  });
});

test("GET /queues keeps CORS and the existing error message on a failed scan", async () => {
  send.mockRejectedValueOnce(new Error("internal detail"));
  const claims = { sub: "customer-1" };
  const response = await handler({ ...route, requestContext: { authorizer: { claims } } });
  expect(response.statusCode).toBe(500);
  expect(response.headers?.["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  expect(JSON.parse(response.body)).toEqual({ message: "Failed to retrieve queues" });
});
