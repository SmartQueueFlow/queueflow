import type { APIGatewayProxyEvent } from "aws-lambda";
import { test, expect, vi } from "vitest";
import { proxy } from "./http";
import { endpoints } from "./routes";
const endpointsWithAuth = endpoints.filter((e) => e[3] !== "public");
test.each(endpointsWithAuth)(
  "%s %s checks credentials before dispatch",
  async (httpMethod, resource, _action, access, target) => {
    const run = vi.fn(),
      origin = "https://bank.example";
    vi.stubEnv("QUEUE_ALLOWED_ORIGIN", origin);
    try {
      const event = {
        httpMethod,
        resource,
        headers: { origin },
        pathParameters: { publicId: "bank" },
        requestContext: {},
        body: '{"role":"Admin"}',
      } as unknown as APIGatewayProxyEvent;
      const result = await proxy(target, run)(event);
      expect(result.statusCode).toBe(401);
      expect(result.headers?.["Cache-Control"]).toContain("no-store");
      if (access === "guest" && httpMethod === "POST") {
        event.headers = {
          origin: "https://unapproved.example",
          "X-Guest-Token": "a".repeat(64),
        };
        expect((await proxy(target, run)(event)).statusCode).toBe(403);
      }
      expect(run).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  },
);
test("internal errors never echo a sensitive request", async () => {
  const run = vi.fn().mockRejectedValue(Error("sensitive"));
  const result = await proxy(
    "guest",
    run,
  )({
    resource: "/public/services/{publicId}",
    httpMethod: "GET",
    requestContext: {},
    body: '{"secret":"sensitive"}',
  } as APIGatewayProxyEvent);
  expect(result.statusCode).toBe(500);
  expect(result.body).not.toContain("sensitive");
});
