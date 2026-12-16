// JSON payloads for docs/queue-api.md. Use `import type` in clients and handlers.
export type QueueStatus = "OPEN" | "PAUSED";

export interface Queue {
  id: string;
  name: string;
  status: QueueStatus;
}

export interface CreateQueueRequest {
  name: string;
}

export interface UpdateQueueRequest {
  status: QueueStatus;
}

export interface ListQueuesResponse {
  queues: Queue[];
}

export interface QueueResponse {
  queue: Queue;
}

export type TicketStatus = "WAITING" | "CALLED" | "COMPLETED" | "CANCELLED";

export type Ticket = {
  ticketId: string;
  queueId: string;
  number: number;
} & (
  | { status: "WAITING"; ahead: number | null }
  | { status: Exclude<TicketStatus, "WAITING">; ahead: null }
);

export interface TicketResponse {
  ticket: Ticket;
}

export interface GetMyTicketResponse {
  ticket: Ticket | null;
}

export interface GetServiceResponse {
  current: (Ticket & { status: "CALLED" }) | null;
  waitingCount: number;
}

export interface ApiError {
  code: "INVALID_REQUEST" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT";
  message: string;
}
