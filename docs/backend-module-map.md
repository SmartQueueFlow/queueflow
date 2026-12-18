> Historical v1 reference. Use the [v2 release guide](v2-release.md) and [current API](v2-api.md) for the active application.

# Queue Flow backend handoff

`GET /queues` lists queues for signed-in users, who can join through
`POST /queues/{id}/tickets`. Staff can create queues with `POST /queues`,
pause or reopen admissions with `PATCH /queues/{id}`, call the oldest waiting
ticket with `POST /queues/{id}/next` and complete it with
`POST /queues/{id}/tickets/{ticketId}/complete`, even while paused.
Staff can read the current ticket and waiting count through
`GET /queues/{id}/service` in `amplify/functions/staff/service.ts`.
See the [REST contract](queue-api.md) for request and response examples.

## Where to work

Paths are relative to the repository root. Each Lambda directory has a
`resource.ts` definition and a `handler.ts` entry point.

```text
amplify/
  backend.ts                 Amplify resources, environment and table grants
  api.ts                     REST API, Cognito authorizer and CORS
  api.test.ts                Route, permission and gateway tests
  auth/resource.ts           Existing user pool and Staff group
  functions/
    get-queues/              Queue Lambda, retained under its original name
    customer/                Customer Lambda and handler.test.ts
    staff/                   Staff Lambda
    shared/auth.ts           Verified identity and Staff guards
    shared/http.ts           Dispatch and JSON responses
    shared/routes.ts         REST methods, resource templates, access and actions
    health/                  Existing example, outside the registered API
  storage/
    tables.ts                Ticket and waiting table definitions
    keys.ts                  Record types, keys and FIFO query
    storage.test.ts          Offline table and key checks
shared/queue.ts              Public request and response types
```

**Yugeesha** owns `amplify/functions/customer/handler.ts`, its
`handler.test.ts` and customer implementation files added alongside them.
Yugeesha also owns the public contract in `shared/queue.ts` and
`docs/queue-api.md`. Y06–Y08 fit the existing contract.

**Tiran** owns `amplify/backend.ts`, `amplify/api.ts`, `amplify/api.test.ts`,
auth, storage, all Lambda `resource.ts` files, shared backend helpers, queue
and staff modules, and dependencies. Coordinate changes to those files with Tiran.

## Endpoint map

| Target | Lambda entry point | Amplify resource |
| --- | --- | --- |
| Queue | [amplify/functions/get-queues/handler.ts](../amplify/functions/get-queues/handler.ts) | `getQueues` |
| Customer | [amplify/functions/customer/handler.ts](../amplify/functions/customer/handler.ts) | `customer` |
| Staff | [amplify/functions/staff/handler.ts](../amplify/functions/staff/handler.ts) | `staff` |

All operations require a Cognito ID token in `Authorization`. Signed-in access
includes Staff. The response column gives the target success body.

| Method and resource | Target and action | Access | Request body | Success body |
| --- | --- | --- | --- | --- |
| GET /queues | Queue · `listQueues` | Signed in | None | `ListQueuesResponse` |
| POST /queues | Queue · `createQueue` | Staff | `CreateQueueRequest` | `QueueResponse` |
| PATCH /queues/{id} | Queue · `updateQueue` | Staff | `UpdateQueueRequest` | `QueueResponse` |
| POST /queues/{id}/tickets | Customer · `join` | Signed in | None | `TicketResponse` |
| GET /queues/{id}/tickets/me | Customer · `getMine` | Signed in | None | `GetMyTicketResponse` |
| POST /queues/{id}/tickets/{ticketId}/cancel | Customer · `cancel` | Owner | None | `TicketResponse` |
| GET /queues/{id}/service | Staff · `service` | Staff | None | `GetServiceResponse` |
| POST /queues/{id}/next | Staff · `next` | Staff | None | `TicketResponse` |
| POST /queues/{id}/tickets/{ticketId}/complete | Staff · `complete` | Staff | None | `TicketResponse` |

API Gateway answers unauthenticated OPTIONS preflight. The frontend reads the
full stage URL from `custom.apiUrl`. The [production deployment](production-deployment.md)
uses `/prod/` and `https://queueflow.happycloud.work`. Sandboxes use `/dev/`
and `http://localhost:5173`. Gateway errors and Lambda responses use the same
origin as preflight. CDK sets `QUEUE_ALLOWED_ORIGIN` on each routed Lambda.

## Handler interfaces and imports

Use these relative paths from `amplify/functions/customer/handler.ts`.

| Import path | Exports |
| --- | --- |
| `../shared/http` | `createHandler`, `json`, `notImplemented`, types `Action`, `Request` |
| `../shared/auth` | `requireUser`, `requireStaff`, types `Identity`, `GatewayRequest` |
| `../shared/routes` | `routes`, `allowMethods`, `allowHeaders`, type `Route` |
| `../../storage/keys` | `queueKey`, `ticketKey`, `activeKey`, `latestKey`, `waitingKey`, `waitingQuery`, `firstWaitingQuery`, types `QueueRecord`, `TicketRecord` |
| `../../../shared/queue` | Public DTOs including `Ticket`, `TicketResponse`, `GetMyTicketResponse` and `ApiError`. Use `import type`. |

```ts
handler(event: Request): Promise<APIGatewayProxyResult>
action(event: Request, user: Identity): APIGatewayProxyResult | Promise<APIGatewayProxyResult>
json(statusCode: number, body: unknown): APIGatewayProxyResult
```

`createHandler("customer", { join, getMine, cancel })` matches `event.httpMethod`
and the API Gateway template in `event.resource`. Read actual IDs from
`event.pathParameters?.id` and `event.pathParameters?.ticketId`.
The wrapper calls the guard before the action. It supplies
`user: { sub: string, groups: string[] }` or returns 401/403. The action must
still verify ticket ownership against `user.sub`. Ignore client-supplied identity.

Return `json(200, { ticket })` for customer success. Only `getMine` may return
`{ ticket: null }`. Use `json(status, { code, message })` with the contract's
`ApiError` for expected failures. Never return raw storage rows or owner IDs.

## Table references

Read table names from `process.env`. Construct IDs are not physical names.
The grants below cover the operations in the [storage contract](queue-storage.md).
[DynamoDB transaction authorization](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis-iam.html)
uses the item operations in each transaction.

| Variable and construct | Queue | Customer | Staff |
| --- | --- | --- | --- |
| `QUEUE_TABLE` · `QueuesTable` | Scan, PutItem, UpdateItem | GetItem, UpdateItem | GetItem, UpdateItem |
| `TICKET_TABLE` · `TicketsTable` | No access | GetItem, PutItem, UpdateItem, DeleteItem | GetItem, UpdateItem, DeleteItem |
| `WAITING_TABLE` · `WaitingTable` | No access | Query, PutItem, DeleteItem | Query, DeleteItem |

## Y06–Y08 implementation order

Replace only the relevant `notImplemented` action and its corresponding 501
test case in the customer directory. Keep the other placeholders until their
tasks. Use the installed DynamoDB document client and a deterministic fake for
offline tests. Follow the [exact keys and write conditions](queue-storage.md).

1. **Y06 · `join`**. Strongly read the caller's active lock first. Return a
   matching active ticket on retry. For a new join, require OPEN and the
   observed version and sequence in the queue update. Atomically update the
   sequence and write the ticket, waiting entry, active lock and latest pointer.
   Bound retries and re-read the lock on contention. Test duplicate joins,
   distinct callers, paused queues and missing queues.
2. **Y07 · `getMine`**. Verify the queue, follow the active or latest pointer
   for this caller, and check ownership. Count earlier waiting numbers across
   all query pages. Return `ahead: null` outside WAITING. Test foreign tickets,
   no ticket, cancelled gaps, pagination and a called ticket.
3. **Y08 · `cancel`**. Require the verified owner and WAITING in a conditional
   transaction. Mark CANCELLED and delete only the matching FIFO entry and
   lock. Preserve the latest pointer. Test repeat cancellation, wrong owner,
   rejoining and a concurrent call-next.

From the repository root run `npm test -- amplify/functions/customer`, then
`npm test` and `npm run check:backend`. In Windows PowerShell, `npm.cmd`
also works. No AWS connection or generated outputs are needed for these checks.
