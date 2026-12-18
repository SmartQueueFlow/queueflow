// API Gateway and the Lambda handlers use the same REST resource templates.
export const routes = [
  { method: "GET", path: "/queues", target: "queue", access: "user", action: "listQueues" },
  { method: "POST", path: "/queues", target: "queue", access: "staff", action: "createQueue" },
  { method: "PATCH", path: "/queues/{id}", target: "queue", access: "staff", action: "updateQueue" },
  { method: "POST", path: "/queues/{id}/tickets", target: "customer", access: "user", action: "join" },
  { method: "GET", path: "/queues/{id}/tickets/me", target: "customer", access: "user", action: "getMine" },
  { method: "POST", path: "/queues/{id}/tickets/{ticketId}/cancel", target: "customer", access: "user", action: "cancel" },
  { method: "GET", path: "/queues/{id}/service", target: "staff", access: "staff", action: "service" },
  { method: "POST", path: "/queues/{id}/next", target: "staff", access: "staff", action: "next" },
  { method: "POST", path: "/queues/{id}/tickets/{ticketId}/complete", target: "staff", access: "staff", action: "complete" },
] as const;

export type Route = (typeof routes)[number];
export const allowMethods = ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"];
export const allowHeaders = [
  "Content-Type", "Authorization", "X-Amz-Date", "X-Api-Key", "X-Amz-Security-Token", "X-Amz-User-Agent", "X-Guest-Token", "Idempotency-Key",
];
