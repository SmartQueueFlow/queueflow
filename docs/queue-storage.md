> Historical v1 reference. Use the [v2 release guide](v2-release.md) and [current API](v2-api.md) for the active application.

# Queue Flow DynamoDB storage

Use the [key helpers](../amplify/storage/keys.ts) with the DynamoDB document
client. All three tables live in `QueueFlowStorage`. The table names below are
CDK construct IDs. Use the deployed table names from Lambda configuration.
The queue Lambda receives `QUEUE_TABLE`. The customer and staff Lambdas also
receive `TICKET_TABLE` and `WAITING_TABLE`. See the [backend module map](backend-module-map.md)
for the table permissions and handler paths.

## Keys and records

Every partition key is `queueId` (String), the public queue `id`. The existing
`QueuesTable` keeps its original key. The two [additional tables](../amplify/storage/tables.ts)
keep ticket data out of the existing queue scan.

| Table | Key helper | Sort key | Other attributes |
| --- | --- | --- | --- |
| `QueuesTable` | `queueKey(queueId)` | None | `name`, `status`, `lastNumber`, `version`, optional `currentTicketId` |
| `TicketsTable` | `ticketKey(queueId, ticketId)` | `recordKey` (String) = `TICKET#<ticketId>` | `ticketId`, `ownerSub`, `number`, `status` |
| `TicketsTable` | `activeKey(queueId, sub)` | `recordKey` (String) = `ACTIVE#<sub>` | `ticketId` while WAITING or CALLED |
| `TicketsTable` | `latestKey(queueId, sub)` | `recordKey` (String) = `LATEST#<sub>` | `ticketId` of the most recent join, including terminal tickets |
| `WaitingTable` | `waitingKey(queueId, number)` | `ticketNumber` (Number) = ticket `number` | `ticketId` while WAITING |

New queues start OPEN with numeric `lastNumber = 0` and `version = 0`.
Omit `currentTicketId` when idle. Each metadata change increments `version`.
Numbers start at 1, increase per queue and never reset. Preserve existing rows.
Do not assume a missing counter on a legacy queue means zero. Verify its history
before enabling joins. This change performs no backfill.

Use the verified Cognito `sub` for ownership and both user keys. Keep it private.
Project only the [API fields](queue-api.md). Compute `ahead` at read time.

## Y06 join transaction

1. Strongly read the active key first. If present, follow its ticket ID in the
   same queue and verify the owner and active status. Return that ticket on a
   retry, even if admissions have since paused. Re-read on a concurrent change.
2. Strongly read the queue. Return 404 for a missing queue or 409 for a paused
   queue. For an initialized OPEN queue, capture `version = v` and
   `lastNumber = n`. Generate a server ticket ID and use `n + 1` as its number.
3. Submit one [TransactWriteItems request](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html)
   with the five actions below. Put the queue conditions on its update so the
   transaction touches each key once. Use expression aliases for reserved
   attribute names such as `status` and `number`.

| Action | Condition and write |
| --- | --- |
| Update queue | Require `attribute_exists(queueId)`, `status = OPEN`, `version = v` and `lastNumber = n`. Set `lastNumber = n + 1` and `version = v + 1`. Preserve the current slot. |
| Put ticket | Require `attribute_not_exists(recordKey)`. Store the ID, verified owner, number and WAITING status. |
| Put FIFO entry | Require `attribute_not_exists(ticketNumber)`. Store the same ticket ID under number `n + 1`. |
| Put active lock | Require `attribute_not_exists(recordKey)`. Store the ticket ID. |
| Put latest pointer | Set the ticket ID, replacing any prior pointer for this user and queue. |

On contention or an uncertain result, re-read the lock before attempting another
allocation. Retry conflicts with fresh state and a bounded retry count. Never
increment the sequence separately or overwrite an active lock.

## FIFO and release invariants

- `firstWaitingQuery(tableName, queueId)` uses a [base table query](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Query.html) with
  `ConsistentRead: true`, ascending numeric order and `Limit: 1`. No filter or
  secondary index is needed. For counts, omit the limit and follow every
  `LastEvaluatedKey`. For `ahead`, count only keys below the ticket number.
- **Call** in one transaction. Require a free current slot on an existing queue,
  set it to the selected ID, increment the version, change the matching ticket
  from WAITING to CALLED and delete its matching FIFO entry. Keep the lock.
  A paused queue can drain. Re-query if another operation wins the race.
- **Cancel** in one transaction. Require the verified owner and WAITING status,
  mark CANCELLED and delete the matching FIFO entry and active lock.
- **Complete** in one transaction. Require the matching current ID and CALLED
  status, mark COMPLETED, remove the current slot, increment the version and
  delete the matching active lock.

Condition every FIFO and lock deletion on the stored `ticketId` matching the
ticket being changed. Retain both the terminal ticket and latest pointer.
Pausing or reopening changes only admission status and version.
