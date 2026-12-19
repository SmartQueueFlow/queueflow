import type { APIGatewayProxyEvent, APIGatewayProxyResult } from "aws-lambda";
import { requireStaff, requireUser, type GatewayRequest, type Identity } from "./auth";
import { allowHeaders, allowMethods, routes, type Route } from "./routes";

export type Request = GatewayRequest &
  Pick<APIGatewayProxyEvent, "httpMethod" | "resource"> &
  Partial<Pick<APIGatewayProxyEvent, "body" | "pathParameters">>;

export type Action = (
  event: Request,
  user: Identity,
) => APIGatewayProxyResult | Promise<APIGatewayProxyResult>;

export function json(statusCode: number, body: unknown): APIGatewayProxyResult {
  const origin = process.env.QUEUE_ALLOWED_ORIGIN;
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "private, no-store",
      ...(origin && !origin.includes("*") && { "Access-Control-Allow-Origin": origin }),
      "Access-Control-Allow-Methods": allowMethods.join(","),
      "Access-Control-Allow-Headers": allowHeaders.join(","),
    },
    body: JSON.stringify(body),
  };
}

export function notImplemented() {
  return json(501, { code: "NOT_IMPLEMENTED", message: "This operation is not implemented yet." });
}

export function createHandler<T extends Route["target"]>(
  target: T,
  actions: Record<Extract<Route, { target: T }>["action"], Action>,
) {
  const operations: Partial<Record<Route["action"], Action>> = actions;
  return async (event: Request): Promise<APIGatewayProxyResult> => {
    const route = routes.find((entry) =>
      entry.target === target && entry.method === event.httpMethod && entry.path === event.resource
    );
    if (!route) return json(404, { code: "NOT_FOUND", message: "Route not found." });

    const user = route.access === "staff" ? requireStaff(event) : requireUser(event);
    if ("statusCode" in user) return json(user.statusCode, user.error);

    const action = operations[route.action] ?? notImplemented;
    try {
      return await action(event, user);
    } catch {
      return json(500, { code: "INTERNAL_ERROR", message: "Request failed." });
    }
  };
}
