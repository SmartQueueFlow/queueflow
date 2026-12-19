> Historical v1 reference. Use the [v2 release guide](v2-release.md) and [current API](v2-api.md) for the active application.

# Queue Flow REST contract

This document defines the target API for one organization with multiple queues and
one counter per queue. The [shared DTOs](../shared/queue.ts) describe the JSON
request and response bodies. Import them with `import type`.

## Compatibility with the current app

All nine operations are registered in the [backend module map](backend-module-map.md).
`GET /queues`, `POST /queues` and `PATCH /queues/{id}` return public queue summaries. The list
handler reads all DynamoDB pages and maps `queueId` to `id`. It skips legacy
rows without a usable ID, name or recognized status and leaves them unchanged.
Signed-in users can join, recover and cancel tickets. Staff can call and complete
tickets and view the current ticket and waiting count. CORS allows
GET, POST, PATCH and OPTIONS from `https://queueflow.happycloud.work` in
production and `http://localhost:5173` in development.

## Requests and errors

- Append paths to `custom.apiUrl` from `amplify_outputs.json`. Keep the stage
  path (`/prod/` or `/dev/`) and use one slash at the join.
- Send the Cognito ID token in `Authorization` on every operation. **Staff**
  requires membership in the verified Cognito group `Staff`. **Signed in**
  includes staff. Identify the caller by the verified `sub`. Ignore any
  client-supplied identity or role. Responses omit customer identifiers.
- Use `application/json` for bodies. Only create and update take request bodies.
  Substitute URL-encoded queue and ticket IDs for `{id}` and `{ticketId}`.
- Application errors use `ApiError`. Branch on HTTP status and code. Treat the
  message as display text. Gateway and unexpected server errors can have a
  different shape or no JSON body, so fall back to the HTTP status.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | Invalid input |
| 401 | `UNAUTHENTICATED` | Missing or invalid session |
| 403 | `FORBIDDEN` | Missing permission or ownership |
| 404 | `NOT_FOUND` | Queue or ticket missing from the specified path |
| 409 | `CONFLICT` | Current state prevents the action |

## Queues

### GET /queues

**Signed in.** Return all queue summaries, including paused queues. An empty
list is `{"queues":[]}`.

- 200 `ListQueuesResponse` — `{"queues":[{"id":"q1","name":"Reception","status":"OPEN"}]}`
- 401 `ApiError` — `{"code":"UNAUTHENTICATED","message":"Sign in to list queues."}`

### POST /queues

**Staff.** Trim the name and require 1–80 characters. The server assigns a
stable ID and opens the queue.

- Body `CreateQueueRequest` — `{"name":"Reception"}`
- 201 `QueueResponse` — `{"queue":{"id":"q1","name":"Reception","status":"OPEN"}}`
- 400 `ApiError` — `{"code":"INVALID_REQUEST","message":"Queue name must contain 1–80 characters."}`

### PATCH /queues/{id}

**Staff.** Set admissions to `OPEN` or `PAUSED`. Repeating the current status
succeeds. Pausing blocks new admissions while existing tickets remain
serviceable. Changing status preserves the queue's number sequence and current ticket.

- Body `UpdateQueueRequest` — `{"status":"PAUSED"}`
- 200 `QueueResponse` — `{"queue":{"id":"q1","name":"Reception","status":"PAUSED"}}`
- 400 `ApiError` — `{"code":"INVALID_REQUEST","message":"Status must be OPEN or PAUSED."}`
- 403 `ApiError` — `{"code":"FORBIDDEN","message":"Only staff can change admissions."}`
- 404 `ApiError` — `{"code":"NOT_FOUND","message":"Queue not found."}`

## Customer tickets

Ticket numbers increase per queue without a daily reset. Display `number` and
use `ticketId` for actions. The only transitions are
`WAITING → CALLED → COMPLETED` and `WAITING → CANCELLED`. A customer can hold
one active (`WAITING` or `CALLED`) ticket per queue. Completion or cancellation
releases that slot and preserves the latest ticket for recovery.

`ahead` counts earlier tickets still waiting in the same queue. Zero means
first in line. Exclude called tickets and skip gaps in numbering. Use `null`
when the count is unknown or the ticket is no longer waiting.

### POST /queues/{id}/tickets

**Signed in.** Return the caller's existing active ticket on retry. Otherwise,
issue a new waiting ticket only if the queue is open.

- 200 `TicketResponse` — `{"ticket":{"ticketId":"t42","queueId":"q1","number":42,"status":"WAITING","ahead":2}}`
- 409 `ApiError` — `{"code":"CONFLICT","message":"This queue is paused."}`

### GET /queues/{id}/tickets/me

**Signed in.** Return the caller's active ticket, otherwise their latest
terminal ticket. Only this operation can return a null `ticket` for an
existing queue where the caller has never joined.

- 200 `GetMyTicketResponse` — `{"ticket":{"ticketId":"t42","queueId":"q1","number":42,"status":"WAITING","ahead":0}}`
- 200 `GetMyTicketResponse` — `{"ticket":null}`
- 404 `ApiError` — `{"code":"NOT_FOUND","message":"Queue not found."}`

### POST /queues/{id}/tickets/{ticketId}/cancel

**Signed in, ticket owner only.** Cancel a waiting ticket. A repeat or a
call that wins the race makes cancellation fail with 409.

- 200 `TicketResponse` — `{"ticket":{"ticketId":"t42","queueId":"q1","number":42,"status":"CANCELLED","ahead":null}}`
- 409 `ApiError` — `{"code":"CONFLICT","message":"Ticket is no longer waiting."}`

## Counter service

### GET /queues/{id}/service

**Staff.** Return the current called ticket or `null` when the counter is free.
`waitingCount` counts only waiting tickets in this queue. The response excludes
customer identities.

- 200 `GetServiceResponse` — `{"current":{"ticketId":"t43","queueId":"q1","number":43,"status":"CALLED","ahead":null},"waitingCount":2}`
- 200 `GetServiceResponse` — `{"current":null,"waitingCount":0}`
- 403 `ApiError` — `{"code":"FORBIDDEN","message":"Staff membership is required."}`
- 404 `ApiError` — `{"code":"NOT_FOUND","message":"Queue not found."}`

### POST /queues/{id}/next

**Staff.** Call the oldest waiting ticket by ascending number, even while
paused. Return 409 if the counter is busy or nobody is waiting.

- 200 `TicketResponse` — `{"ticket":{"ticketId":"t43","queueId":"q1","number":43,"status":"CALLED","ahead":null}}`
- 404 `ApiError` — `{"code":"NOT_FOUND","message":"Queue not found."}`
- 409 `ApiError` — `{"code":"CONFLICT","message":"The counter already has a called ticket."}`
- 409 `ApiError` — `{"code":"CONFLICT","message":"No tickets are waiting."}`

### POST /queues/{id}/tickets/{ticketId}/complete

**Staff.** Complete only the specified queue's current called ticket and free
the counter. A stale or repeated completion cannot clear a newer ticket.

- 200 `TicketResponse` — `{"ticket":{"ticketId":"t43","queueId":"q1","number":43,"status":"COMPLETED","ahead":null}}`
- 404 `ApiError` — `{"code":"NOT_FOUND","message":"Ticket not found."}`
- 409 `ApiError` — `{"code":"CONFLICT","message":"Ticket is not the current called ticket."}`
