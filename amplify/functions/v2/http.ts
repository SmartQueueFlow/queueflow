import { createHash, scryptSync } from "node:crypto";
import type { APIGatewayProxyEvent } from "aws-lambda";
import type { StaffProfile } from "../../../shared/v2";
import { json } from "../shared/http";
import { isContention } from "../customer/storage";
import { authorize, demand, Fault } from "./access";
import { endpoints, type Endpoint } from "./routes";
import { check, commit, get, put, staffKey, type Write } from "./store";

export type Body = Record<string, unknown>;
export type Context = {
  action: Endpoint[2];
  actor: string;
  profile?: StaffProfile;
  body: Body;
  params: Record<string, string>;
  query: Record<string, string>;
  request: string;
  hash: string;
  ip: string;
};
export interface Result {
  data: object;
  writes?: Write[];
  once?: object;
  after?: () => Promise<void>;
}
export type Handler = (ctx: Context) => Promise<Result>;
export function fields(body: Body, ...allowed: string[]) {
  demand(
    Object.keys(body).every((k) => allowed.includes(k)),
    "Unexpected field.",
  );
}
export function str(value: unknown, max = 80, min = 1) {
  demand(
    typeof value === "string" &&
      value.trim().length >= min &&
      [...value.trim()].length <= max,
    "Check field length.",
  );
  return value.trim();
}
export function id(value: unknown): string {
  demand(
    typeof value === "string" && /^[\w-]{1,100}$/.test(value),
    "Invalid ID.",
  );
  return value;
}
export function conflict(
  ok: unknown,
  message = "This record changed. Refresh and retry.",
): asserts ok {
  demand(ok, message, 409);
}
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const expiry = (seconds = 86400) =>
  Math.floor(Date.now() / 1000) + seconds;
type Operation = { hash: string; result: object };
const codes: Record<number, string> = {
  400: "INVALID_REQUEST",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  429: "THROTTLED",
};

export function proxy(target: Endpoint[4], run: Handler) {
  return async (event: APIGatewayProxyEvent) => {
    try {
      const route = endpoints.find(
        ([method, path, , , lambda]) =>
          lambda === target &&
          method === event.httpMethod &&
          path === event.resource,
      );
      demand(route, "Route unavailable.", 404);
      const [method, , action, access] = route;
      const headers = Object.fromEntries(
        Object.entries(event.headers ?? {}).map(([k, v]) => [
          k.toLowerCase(),
          v,
        ]),
      );
      const write = method !== "GET";
      const params = Object.fromEntries(
        Object.entries(event.pathParameters ?? {}).map(([k, v]) => [k, id(v)]),
      );
      const query = (event.queryStringParameters ?? {}) as Record<
        string,
        string
      >;
      for (let attempt = 0; attempt < 4; attempt++) {
        let actor = "",
          profile: StaffProfile | undefined;
        if (access === "guest" || access === "public") {
          if (write)
            demand(
              headers.origin &&
                headers.origin === process.env.QUEUE_ALLOWED_ORIGIN,
              "Untrusted origin.",
              403,
            );
          if (access === "guest") {
            const token = headers["x-guest-token"];
            demand(
              token && /^[a-f0-9]{64}$/.test(token),
              "Guest credential required.",
              401,
            );
            actor = digest(params.publicId + ":" + token);
          }
        } else {
          const user = await authorize(event, access, (sub) =>
            get<StaffProfile>(staffKey(sub)),
          );
          actor = user.sub;
          profile = user.profile;
        }
        let body: Body = {};
        if (event.body) {
          demand(event.body.length <= 8192 && !event.isBase64Encoded);
          try {
            body = JSON.parse(event.body);
          } catch {
            throw new Fault(400, "Invalid JSON.");
          }
          demand(body && typeof body === "object" && !Array.isArray(body));
        }
        const request = write ? id(headers["idempotency-key"]) : "";
        const operation = action === "serve" ? params.action : action;
        const op = "OP#" + actor + "#" + operation + "#" + request;
        const payload = JSON.stringify([params, body]);
        const hash =
          action === "createStaff" && body.temporaryPassword
            ? scryptSync(payload, op, 32).toString("hex")
            : digest(payload);
        if (write) {
          const existing = await get<Operation>(op);
          if (existing) {
            conflict(
              existing.hash === hash,
              "Request key reused for different input.",
            );
            return json(200, existing.result);
          }
        }
        try {
          const result = await run({
            action,
            actor,
            profile,
            body,
            params,
            query,
            request,
            hash,
            ip: event.requestContext.identity?.sourceIp ?? "unknown",
          });
          if (write) {
            const writes = result.writes ?? [];
            if (profile) writes.push(check(staffKey(actor), profile.version));
            writes.push(put(op, { hash, result: result.data }, 0, expiry()));
            await commit(writes);
          }
          if (result.after)
            await result
              .after()
              .catch(() => console.warn("Statistics reconciliation needed"));
          return json(200, { ...result.data, ...result.once });
        } catch (error) {
          if (!isContention(error)) throw error;
          await new Promise((resolve) =>
            setTimeout(resolve, 10 * 2 ** attempt + Math.random() * 20),
          );
        }
      }
      throw new Fault(409, "Data changed. Refresh and try again.");
    } catch (error) {
      if (error instanceof Fault)
        return json(error.status, {
          code: codes[error.status],
          message: error.message,
        });
      return json(500, {
        code: "INTERNAL_ERROR",
        message: "Couldn’t confirm this request. Refresh before retrying.",
      });
    }
  };
}
