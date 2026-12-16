import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import type { ApiError, TicketResponse } from "../../../shared/queue";
import {
  activeKey,
  latestKey,
  queueKey,
  ticketKey,
  waitingKey,
  type QueueRecord,
  type TicketRecord,
} from "../../storage/keys";
import { json, type Action } from "../shared/http";

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const maxAttempts = 4;

async function read<T>(table: string, key: Record<string, string>): Promise<T | undefined> {
  const { Item } = await client.send(
    new GetCommand({
      TableName: table,
      Key: key,
      ConsistentRead: true,
    }),
  );
  return Item as T | undefined;
}

function success({ ticketId, queueId, number, status }: TicketRecord) {
  return json(200, {
    ticket: { ticketId, queueId, number, status, ahead: null },
  } satisfies TicketResponse);
}

function conflict(message: string) {
  return json(409, { code: "CONFLICT", message } satisfies ApiError);
}

function isContention(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (error.name === "TransactionConflictException") return true;
  if (error.name !== "TransactionCanceledException") return false;
  // A cancellation can also indicate a validation or capacity failure.
  const reasons = "CancellationReasons" in error && error.CancellationReasons;
  return (
    !Array.isArray(reasons) ||
    reasons.every(
      ({ Code }) =>
        Code === "None" || Code === "ConditionalCheckFailed" || Code === "TransactionConflict",
    )
  );
}

function validCounter(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
}

async function readActive(queueId: string, sub: string) {
  const tickets = process.env.TICKET_TABLE!;
  const lock = await read<{ ticketId: string }>(tickets, activeKey(queueId, sub));
  if (!lock) return;

  const ticket = await read<TicketRecord>(tickets, ticketKey(queueId, lock.ticketId));
  if (
    ticket &&
    ticket.ownerSub === sub &&
    ticket.queueId === queueId &&
    ticket.ticketId === lock.ticketId &&
    (ticket.status === "WAITING" || ticket.status === "CALLED")
  ) {
    return ticket;
  }
  // Completion or cancellation may have removed the lock between reads.
  return "retry";
}

async function allocate(queue: QueueRecord, sub: string) {
  const { queueId, version, lastNumber } = queue;
  const ticketId = randomUUID();
  const ticket: TicketRecord = {
    ...ticketKey(queueId, ticketId),
    ticketId,
    ownerSub: sub,
    number: lastNumber + 1,
    status: "WAITING",
  };
  const tickets = process.env.TICKET_TABLE!;
  await client.send(
    new TransactWriteCommand({
      ClientRequestToken: ticketId,
      TransactItems: [
        {
          Update: {
            TableName: process.env.QUEUE_TABLE!,
            Key: queueKey(queueId),
            ConditionExpression:
              "attribute_exists(queueId) AND #status = :open AND #version = :version AND lastNumber = :last",
            UpdateExpression: "SET lastNumber = :next, #version = :nextVersion",
            ExpressionAttributeNames: { "#status": "status", "#version": "version" },
            ExpressionAttributeValues: {
              ":open": "OPEN",
              ":version": version,
              ":last": lastNumber,
              ":next": ticket.number,
              ":nextVersion": version + 1,
            },
          },
        },
        {
          Put: {
            TableName: tickets,
            Item: ticket,
            ConditionExpression: "attribute_not_exists(recordKey)",
          },
        },
        {
          Put: {
            TableName: process.env.WAITING_TABLE!,
            Item: { ...waitingKey(queueId, ticket.number), ticketId },
            ConditionExpression: "attribute_not_exists(ticketNumber)",
          },
        },
        {
          Put: {
            TableName: tickets,
            Item: { ...activeKey(queueId, sub), ticketId },
            ConditionExpression: "attribute_not_exists(recordKey)",
          },
        },
        {
          Put: {
            TableName: tickets,
            Item: { ...latestKey(queueId, sub), ticketId },
          },
        },
      ],
    }),
  );
  return ticket;
}

export const join: Action = async (event, { sub }) => {
  const queueId = event.pathParameters?.id;
  if (!queueId?.trim()) {
    return json(400, {
      code: "INVALID_REQUEST",
      message: "Queue ID is required.",
    } satisfies ApiError);
  }

  let writeError: unknown;
  // Even after the last write or a lost response, check for a committed ticket.
  for (let attempt = 0; attempt <= maxAttempts; attempt++) {
    const active = await readActive(queueId, sub);
    if (active === "retry") continue;
    if (active) return success(active);
    if (writeError && !isContention(writeError)) throw writeError;
    if (attempt === maxAttempts) break;

    const queue = await read<QueueRecord>(process.env.QUEUE_TABLE!, queueKey(queueId));
    if (!queue)
      return json(404, { code: "NOT_FOUND", message: "Queue not found." } satisfies ApiError);
    if (queue.status !== "OPEN") return conflict("This queue is paused.");
    if (!validCounter(queue.version) || !validCounter(queue.lastNumber)) {
      return conflict("This queue is not ready for new tickets.");
    }

    try {
      return success(await allocate(queue, sub));
    } catch (error) {
      writeError = error;
    }
  }
  return conflict("Could not join the queue. Please try again.");
};
