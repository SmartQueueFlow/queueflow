import type { ApiError } from "../../../shared/queue";

type Claims = Record<string, unknown>;

// Only API Gateway's verified REST Cognito or HTTP JWT authorizer context is trusted.
export type GatewayRequest = {
  requestContext?: {
    authorizer?: {
      claims?: Claims | null;
      jwt?: { claims?: Claims | null };
    } | null;
  };
};

export type Identity = { sub: string; groups: string[] };
type Denial = { statusCode: 401 | 403; error: ApiError };

function readGroups(value: unknown): string[] {
  // Gateway can serialize the token's array as CSV, a bracketed list, or JSON.
  if (typeof value === "string") {
    const text = value.trim();
    if (text.startsWith("[") && text.includes('"')) {
      try {
        value = JSON.parse(text);
      } catch {
        return [];
      }
    } else {
      const bracketed = text.startsWith("[") && text.endsWith("]");
      const list = bracketed ? text.slice(1, -1).trim() : text;
      value = bracketed && !list.includes(",")
        ? list.split(/ +/)
        : list.split(",").map((name) => name.trim());
    }
  }

  if (!Array.isArray(value)) return [];
  if (!value.every((name) => typeof name === "string" && /^[^\s,[\]"]+$/.test(name))) {
    return [];
  }
  return value;
}

export function requireUser(event: GatewayRequest): Identity | Denial {
  const authorizer = event.requestContext?.authorizer;
  const claims = authorizer?.claims ?? authorizer?.jwt?.claims;
  const sub = claims?.sub;
  const mixedAuthorizers = authorizer?.claims !== undefined && authorizer.jwt !== undefined;

  if (mixedAuthorizers || typeof sub !== "string" || !sub || /\s/.test(sub)) {
    return {
      statusCode: 401,
      error: { code: "UNAUTHENTICATED", message: "Sign in to continue." },
    };
  }

  return { sub, groups: readGroups(claims["cognito:groups"]) };
}

export function requireStaff(event: GatewayRequest): Identity | Denial {
  const user = requireUser(event);
  if ("statusCode" in user || user.groups.includes("Staff")) return user;

  return {
    statusCode: 403,
    error: { code: "FORBIDDEN", message: "Staff membership is required." },
  };
}
