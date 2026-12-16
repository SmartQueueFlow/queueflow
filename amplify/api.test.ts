import { Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { UserPool } from "aws-cdk-lib/aws-cognito";
import { Function } from "aws-cdk-lib/aws-lambda";
import { expect, test, vi } from "vitest";
import { defineApi } from "./api";
import { handler as queue } from "./functions/get-queues/handler";
import { handler as customer } from "./functions/customer/handler";
import { handler as staff } from "./functions/staff/handler";

vi.mock("@aws-sdk/client-dynamodb", () => ({ DynamoDBClient: class {} }));
vi.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: { from: () => ({ send: vi.fn() }) },
  ScanCommand: class {},
}));

const origin = "http://localhost:5173";
const handlers = { queue, customer, staff };
const contract = [
  ["GET", "/queues", "queue", "user"],
  ["POST", "/queues", "queue", "staff"],
  ["PATCH", "/queues/{id}", "queue", "staff"],
  ["POST", "/queues/{id}/tickets", "customer", "user"],
  ["GET", "/queues/{id}/tickets/me", "customer", "user"],
  ["POST", "/queues/{id}/tickets/{ticketId}/cancel", "customer", "user"],
  ["GET", "/queues/{id}/service", "staff", "staff"],
  ["POST", "/queues/{id}/next", "staff", "staff"],
  ["POST", "/queues/{id}/tickets/{ticketId}/complete", "staff", "staff"],
] as const;

test("the REST API protects every operation and allows browser preflight and errors", () => {
  const stack = new Stack();
  const pool = UserPool.fromUserPoolId(stack, "Pool", "eu-north-1_example");
  const api = defineApi(stack, pool, {
    queue: Function.fromFunctionName(stack, "Queue", "test-queue"),
    customer: Function.fromFunctionName(stack, "Customer", "test-customer"),
    staff: Function.fromFunctionName(stack, "Staff", "test-staff"),
  });
  const template = Template.fromStack(stack);
  const methods = Object.values(template.findResources("AWS::ApiGateway::Method"))
    .map((item) => item.Properties);
  const authorizers = template.findResources("AWS::ApiGateway::Authorizer");
  const [authorizerId] = Object.keys(authorizers);
  expect(authorizers[authorizerId].Properties.Type).toBe("COGNITO_USER_POOLS");
  expect(methods.filter((m) => m.HttpMethod !== "OPTIONS")).toHaveLength(contract.length);

  for (const [method, path, target] of contract) {
    const resourceId = stack.resolve(api.root.resourceForPath(path).resourceId);
    const atPath = methods.filter((m) => m.ResourceId.Ref === resourceId.Ref);
    const operation = atPath.find((m) => m.HttpMethod === method);
    expect(operation).toMatchObject({
      AuthorizationType: "COGNITO_USER_POOLS",
      AuthorizerId: { Ref: authorizerId },
      Integration: { Type: "AWS_PROXY" },
    });
    expect(JSON.stringify(operation.Integration.Uri)).toContain(`test-${target}`);

    const options = atPath.find((m) => m.HttpMethod === "OPTIONS");
    expect(options).toMatchObject({ AuthorizationType: "NONE", Integration: { Type: "MOCK" } });
    const headers = options.Integration.IntegrationResponses[0].ResponseParameters;
    expect(headers["method.response.header.Access-Control-Allow-Origin"]).toBe(`'${origin}'`);
    expect(headers["method.response.header.Access-Control-Allow-Methods"]).toContain(method);
    expect(headers["method.response.header.Access-Control-Allow-Headers"]).toContain("Authorization");
    expect(headers["method.response.header.Access-Control-Allow-Headers"]).toContain("Content-Type");
  }

  for (const type of ["DEFAULT_4XX", "DEFAULT_5XX"]) {
    template.hasResourceProperties("AWS::ApiGateway::GatewayResponse", {
      ResponseType: type,
      ResponseParameters: { "gatewayresponse.header.Access-Control-Allow-Origin": `'${origin}'` },
    });
  }
}, 30_000);

test.each(contract)("%s %s checks identity and permissions before dispatch", async (
  httpMethod, resource, target, access,
) => {
  const handler = handlers[target];
  const event = { httpMethod, resource, body: JSON.stringify({ role: "Staff", sub: "forged" }) };
  const missing = await handler(event);
  expect(missing.statusCode).toBe(401);
  expect(missing.headers?.["Access-Control-Allow-Origin"]).toBe(origin);
  expect(JSON.parse(missing.body).code).toBe("UNAUTHENTICATED");

  if (access === "user") return;
  const claims = { sub: "caller" };
  const denied = await handler({ ...event, requestContext: { authorizer: { claims } } });
  expect(denied.statusCode).toBe(403);
  expect(denied.headers?.["Access-Control-Allow-Origin"]).toBe(origin);
  expect(JSON.parse(denied.body).code).toBe("FORBIDDEN");

  const authorized = { ...claims, "cognito:groups": "Staff" };
  const result = await handler({ ...event, requestContext: { authorizer: { claims: authorized } } });
  expect(result.headers?.["Access-Control-Allow-Origin"]).toBe(origin);
  if (target === "queue" || resource === "/queues/{id}/next") {
    // Staff reach validation with no name, status or path parameters.
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).code).toBe("INVALID_REQUEST");
    return;
  }
  expect(result.statusCode).toBe(501);
  expect(JSON.parse(result.body).code).toBe("NOT_IMPLEMENTED");
});

test("a route sent to the wrong Lambda cannot fall through to a different operation", async () => {
  const result = await customer({ httpMethod: "POST", resource: "/queues/{id}/next" });
  expect(result.statusCode).toBe(404);
  expect(result.headers?.["Access-Control-Allow-Origin"]).toBe(origin);
});
