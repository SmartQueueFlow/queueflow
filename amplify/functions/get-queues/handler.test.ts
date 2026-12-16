import { expect, test, vi } from "vitest";
import { handler } from "./handler";

const send = vi.hoisted(() => vi.fn());
vi.mock("@aws-sdk/client-dynamodb", () => ({ DynamoDBClient: class {} }));
vi.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: { from: () => ({ send }) },
  ScanCommand: class {},
}));

test("GET /queues rejects a missing sub before reading DynamoDB", async () => {
  send.mockClear();
  const claims = { "cognito:groups": "Staff" };
  const response = await handler({ requestContext: { authorizer: { claims } } });
  expect(response.statusCode).toBe(401);
  expect(JSON.parse(response.body)).toMatchObject({ code: "UNAUTHENTICATED" });
  expect(send).not.toHaveBeenCalled();
});

test("GET /queues still lists queues for a signed-in customer", async () => {
  send.mockResolvedValueOnce({ Items: [] });
  const claims = { sub: "customer-1" };
  const response = await handler({ requestContext: { authorizer: { claims } } });
  expect(response.statusCode).toBe(200);
  expect(JSON.parse(response.body)).toMatchObject({ queues: [] });
});
