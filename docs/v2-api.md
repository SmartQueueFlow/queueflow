# Queue Flow v2 API

[Shared types](../shared/v2.ts) distinguish private records from explicitly projected public summaries and guest tickets. The configured company supplies the namespace on the server. Use JSON over HTTPS with the generated stage prefix. Errors carry `code` and `message`. Expect 400 for malformed input, 401 for authentication, 403 for denied access, 404 for missing or foreign tickets, 409 for conflicts and 429 for limits. Refresh on conflicts.

Only employees sign in. Exactly one of Staff or Admin is required. Staff must have an active profile. Both manage services and counters. Only Admin manages employees, assignments and official QR exports. Only assigned active Staff operate a counter. One employee per counter and one counter per employee. Pause and finish the current ticket before replacing staff. Disable pauses immediately and allows an audited replacement to inherit the slot.

Opening a service link does not join. One browser credential per service holds at most one live ticket. A different service is independent. Clearing browser storage loses access. Only OPEN services and OPEN staffed counters accept confirmed admissions. PAUSED drains, CLOSED requires an empty line and ARCHIVED preserves history. Archive children first.

Each counter has an independent numeric FIFO. WAITING can switch to another eligible tail or become CANCELLED. Calling the head makes it CALLED. Recall preserves the slot. Start moves it to IN_SERVICE and completion to COMPLETED. Only CALLED can become NO_SHOW after grace. All three terminal states free the reservation. Switching preserves the ticket and original join time, resets entry time and number, and commits both lines together. ETA measures time to call and never changes ordering.

## HTTP interface

The [route registry](../amplify/functions/v2/routes.ts) is used by API Gateway and Lambda. All successes use HTTP 200. Lists use `{items, cursor?}` with at most 25 records per page. Pass the returned `cursor` on the same collection. Detail reads return the object itself. Mutations return a stable reference such as `{ticketId}`. Read the detail or snapshot again after every mutation. Only first-time manual provisioning may additionally return `temporaryPassword`.

Send employee ID tokens as `Authorization`. Every mutation requires `Idempotency-Key`, a new UUID per intent. Reuse it and the same body on transport retries. A replay returns the saved reference. Different input conflicts. Use a fresh key after a confirmed conflict and refresh. Keep bodies below 8,192 characters. All version fields refer to the latest read. Unknown writable fields are rejected.

| Access | Method and path | Request and response |
|---|---|---|
| Employee | GET, POST /work/services | List or create with name, description, defaultServiceSeconds (1–86400, initially 300), status (initially PAUSED) |
| Employee | GET, PATCH, DELETE /work/services/{id} | Detail, edit allowed fields with version, or archive with version |
| Employee | GET, POST /work/services/{id}/counters | List or create with label and status |
| Employee | GET, PATCH, DELETE /work/services/{id}/counters/{counterId} | Detail, edit label or status with version, or archive with version. Parent is immutable |
| Admin | GET /admin/assignments?serviceId=… | Counter page with assignee references. Join to the admin staff list in the UI |
| Admin | PUT, DELETE /admin/counters/{counterId}/assignment | Both require serviceId and counter version. PUT requires staffSub and staffVersion |
| Admin | GET, POST /admin/staff | List or provision with workEmail (login), employeeCode, displayName, optional phone, manual boolean and optional temporaryPassword |
| Admin | GET, PATCH, DELETE /admin/staff/{sub} | Detail, edit displayName or phone, set status ACTIVE or DISABLED, or archive. Include version on mutations |
| Admin | POST /admin/staff/{sub}/reset-password | Send reset email for an active profile with version |
| Assigned Staff | GET /staff/me/counter | Returns `{snapshot}`, null when unassigned |
| Assigned Staff | POST /staff/counters/{counterId}/next | Empty JSON object. Re-read head on contention |
| Assigned Staff | POST /staff/counters/{counterId}/tickets/{ticketId}/{action} | Ticket version with start, recall, complete or no-show |
| Public | GET /public/services/{publicId} | PublicService with paginated counters. No directory or employee attributes |
| Guest | POST /public/services/{publicId}/tickets | counterId |
| Guest | GET /public/services/{publicId}/tickets/me | `{ticket}` with the latest GuestTicket or null |
| Guest | POST /public/services/{publicId}/tickets/{ticketId}/switch | sourceCounterId, targetCounterId, version |
| Guest | POST /public/services/{publicId}/tickets/{ticketId}/cancel | sourceCounterId, version |

Guest requests require a 32-byte random capability encoded as 64 lowercase hexadecimal characters in `X-Guest-Token`. Guest writes require the configured Origin. Browsers use Web Locks and local storage over a secure context. The server hashes the credential with the public ID. Recovery expires 24 hours after terminal release. An expired credential returns 401 and the browser replaces it under the same lock. Refresh after expiry. The QR is shareable and cannot establish physical presence. A different browser, profile or cleared storage represents another guest. Any script running on the site could read browser storage. Keep third-party scripts off these pages.

## Durable state and consistency

The existing QueuesTable remains intact for v1 records. TicketsTable retains its string key pair. Under the server namespace `queueId=V2#main`, the sort key distinguishes SERVICE, PUBLIC, COUNTER (service then counter), STAFF, CODE, NAME, INVITE, VISIT, GUEST, MOVE, HANDOVER, OP, RESET, RATE, DURATIONS and MIGRATED records. Public links use a direct lookup. Business records are stored in `data` with a matching top-level `revision` for conditional writes. WaitingTable partitions use `V2#main#<counterId>` and the original numeric ticketNumber. All live reads are strongly consistent. Only operations, reset attempts and rate windows receive the DynamoDB TTL field `v2ExpiresAt`. Reservation expiry is checked by the application. Historical visits are retained.

Each [transaction](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html) checks every mutable snapshot it relies on. A conditional replacement includes the version check on that same item. Admissions update the service live count, counter sequence, waiting count, ticket, FIFO row, reservation and operation reference together. Switching conditions the reservation and parent, replaces both counters and the visit, records the move, and changes both FIFO rows atomically. Serving checks profile and counter revisions, claims the lowest sequence, and releases only the matching reservation at termination. Four attempts bound contention. Service live-count updates serialize admissions and releases across a service. Measure conflicts at peak load.

The ETA uses the latest 30 counter and 100 service completions. The service mean replaces the configured default at five samples. Five baseline observations smooth counter means. The current slot contributes remaining service time plus outstanding call delay. Lower waiting sequences each add one average service and response time. Time is measured in seconds and rounded up only for display. A delayed call beyond the larger of 30 seconds or the observed mean, or service over 1.5 times typical, is flagged uncertain. No processing means no numeric estimate. Statistics are attempted after completion. Positive bias means overestimation. Error is measured from the latest counter entry until call. Reconciliation compares saved samples with completed visits.
