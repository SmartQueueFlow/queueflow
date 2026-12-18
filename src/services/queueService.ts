import { fetchAuthSession } from "aws-amplify/auth";
import { getApiBaseUrl } from "./apiConfig";
import type {
  GetMyTicketResponse,
  ListQueuesResponse,
  Queue,
  Ticket,
  TicketResponse,
} from "../../shared/queue";

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  requestKey?: string;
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
  { method = "GET", body, signal, requestKey }: RequestOptions = {},
): Promise<{ status: number; data: T | undefined }> {
  signal?.throwIfAborted();
  const session = await fetchAuthSession();
  signal?.throwIfAborted();
  const token = session.tokens?.idToken?.toString();
  if (!token) {
    throw new ApiRequestError(401, "UNAUTHENTICATED", "Sign in to continue.");
  }

  // A root-relative URL would discard API Gateway's stage path.
  const url = `${getApiBaseUrl()}/${path.replace(/^\/+/, "")}`;
  if(new URL(url).protocol!=="https:")throw new ApiRequestError(400,"INVALID_REQUEST","HTTPS is required.");
  const headers = new Headers({ Authorization: token });
  if (requestKey) headers.set("Idempotency-Key", requestKey);
  if (body !== undefined) headers.set("Content-Type", "application/json");

  const response = await fetch(url, {
    method,
    redirect:"error",
    cache:"no-store",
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

function isQueueTicket(ticket: Ticket | null | undefined, queueId: string) {
  if (
    !ticket ||
    ticket.queueId !== queueId ||
    typeof ticket.ticketId !== "string" ||
    !ticket.ticketId.trim() ||
    !Number.isSafeInteger(ticket.number) ||
    ticket.number < 1
  )
    return false;

  if (ticket.status === "WAITING") {
    return (
      ticket.ahead === null ||
      (Number.isSafeInteger(ticket.ahead) && ticket.ahead >= 0)
    );
  }
  return (
    ticket.ahead === null &&
    ["CALLED", "COMPLETED", "CANCELLED"].includes(ticket.status)
  );
}

export async function getMyTicket(
  queueId: string,
  signal?: AbortSignal,
): Promise<GetMyTicketResponse> {
  const { status, data } = await apiRequest<GetMyTicketResponse>(
    `/queues/${encodeURIComponent(queueId)}/tickets/me`,
    { signal },
  );
  if (!data || (data.ticket !== null && !isQueueTicket(data.ticket, queueId))) {
    throw new ApiRequestError(
      status,
      "INVALID_RESPONSE",
      "Expected a ticket or null.",
    );
  }
  return data;
}

export async function joinQueue(
  queueId: string,
  signal?: AbortSignal,
): Promise<TicketResponse> {
  const { status, data } = await apiRequest<TicketResponse>(
    `/queues/${encodeURIComponent(queueId)}/tickets`,
    { method: "POST", signal },
  );
  if (!data || !isQueueTicket(data.ticket, queueId)) {
    throw new ApiRequestError(status, "INVALID_RESPONSE", "Expected a ticket.");
  }
  return data;
}

export async function cancelTicket(
  queueId: string,
  ticketId: string,
  signal?: AbortSignal,
): Promise<TicketResponse> {
  const { status, data } = await apiRequest<TicketResponse>(
    `/queues/${encodeURIComponent(queueId)}/tickets/${encodeURIComponent(ticketId)}/cancel`,
    { method: "POST", signal },
  );
  if (
    !data ||
    !isQueueTicket(data.ticket, queueId) ||
    data.ticket.ticketId !== ticketId ||
    data.ticket.status !== "CANCELLED"
  ) {
    throw new ApiRequestError(
      status,
      "INVALID_RESPONSE",
      "Expected the cancelled ticket.",
    );
  }
  return data;
}
