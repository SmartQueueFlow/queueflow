import { expect, test } from "vitest";
import { handler } from "./handler";

test.each([
  ["POST", "/queues/{id}/tickets"],
  ["GET", "/queues/{id}/tickets/me"],
  ["POST", "/queues/{id}/tickets/{ticketId}/cancel"],
])("%s %s explicitly reports an unimplemented customer operation", async (httpMethod, resource) => {
  const response = await handler({
    httpMethod,
    resource,
    pathParameters: { id: "q1", ticketId: "t1" },
    requestContext: { authorizer: { claims: { sub: "customer-1" } } },
  });
  expect(response.statusCode).toBe(501);
  expect(response.headers?.["Access-Control-Allow-Origin"]).toBe("http://localhost:5173");
  expect(JSON.parse(response.body).code).toBe("NOT_IMPLEMENTED");
});
