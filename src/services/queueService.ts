import { fetchAuthSession } from "aws-amplify/auth";
import outputs from "../../amplify_outputs.json";
import type { ListQueuesResponse, Queue } from "../../shared/queue";

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  signal?: AbortSignal;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
  }
}

function httpError(status: number, data: unknown) {
  const error = data && typeof data === "object" ? data : {};
  const code = "code" in error && typeof error.code === "string" && error.code;
  const message =
    "message" in error && typeof error.message === "string" && error.message;
  return new ApiRequestError(
    status,
    code || "HTTP_ERROR",
    message || `Request failed (HTTP ${status}).`,
  );
}

export async function apiRequest<T>(
  path: string,
  { method = "GET", body, signal }: RequestOptions = {},
): Promise<{ status: number; data: T | undefined }> {
  signal?.throwIfAborted();
  const session = await fetchAuthSession();
  signal?.throwIfAborted();
  const token = session.tokens?.idToken?.toString();
  if (!token) {
    throw new ApiRequestError(401, "UNAUTHENTICATED", "Sign in to continue.");
  }

  // A root-relative URL would discard API Gateway's stage path.
  const base = outputs.custom.apiUrl.replace(/\/+$/, "");
  const url = `${base}/${path.replace(/^\/+/, "")}`;
  const headers = new Headers({ Authorization: token });
  if (body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(url, {
    method,
    headers,
    body: JSON.stringify(body),
    signal,
  });

  const { status, ok } = response;
  const text = await response.text();
  let data: unknown;
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      // Gateways can return non-JSON errors. Preserve the HTTP failure below.
      if (ok) {
        throw new ApiRequestError(
          status,
          "INVALID_RESPONSE",
          "Expected a JSON response.",
        );
      }
    }
  }

  if (!ok) throw httpError(status, data);
  return { status, data: data as T | undefined };
}

type QueueRow = Partial<Queue> & { queueId?: string };

export async function getQueues(
  signal?: AbortSignal,
): Promise<ListQueuesResponse> {
  const { status, data } = await apiRequest<{ queues: QueueRow[] }>("/queues", {
    signal,
  });
  if (!data || !Array.isArray(data.queues)) {
    throw new ApiRequestError(
      status,
      "INVALID_RESPONSE",
      "Expected a list of queues.",
    );
  }
  const queues = data.queues.map((queue) => {
    // The current handler returns DynamoDB's queueId for the public id.
    const { id, queueId, name, status: availability } = queue ?? {};
    const publicId = id ?? queueId;
    if (
      typeof publicId !== "string" ||
      !publicId.trim() ||
      typeof name !== "string" ||
      !name.trim() ||
      (availability !== "OPEN" && availability !== "PAUSED")
    ) {
      throw new ApiRequestError(
        status,
        "INVALID_RESPONSE",
        "Invalid queue summary.",
      );
    }
    return { id: publicId, name, status: availability };
  });
  return { ...data, queues };
}
