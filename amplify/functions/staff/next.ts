import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import type { ApiError, TicketResponse } from "../../../shared/queue";
import { firstWaitingQuery, queueKey, ticketKey, waitingKey } from "../../storage/keys";
import { json, type Action } from "../shared/http";

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const maxAttempts = 4;

function conflict(message: string) {
  return json(409, { code: "CONFLICT", message } satisfies ApiError);
}

function isContention(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (error.name === "TransactionConflictException") return true;
  if (error.name !== "TransactionCanceledException") return false;
  const reasons = "CancellationReasons" in error && error.CancellationReasons;
  return !Array.isArray(reasons) || reasons.every(({ Code }) =>
    Code === "None" || Code === "ConditionalCheckFailed" || Code === "TransactionConflict"
  );
}

function claimTicket(queueId: string, ticketId: string, number: number) {
  return client.send(new TransactWriteCommand({
    TransactItems: [
      {
        Update: {
          TableName: process.env.QUEUE_TABLE!,
          Key: queueKey(queueId),
          // Pausing stops admissions only. The current slot must still be free.
          ConditionExpression: "attribute_exists(queueId) AND attribute_not_exists(currentTicketId)",
          UpdateExpression: "SET currentTicketId = :id ADD #version :one",
          ExpressionAttributeNames: { "#version": "version" },
          ExpressionAttributeValues: { ":id": ticketId, ":one": 1 },
        },
      },
      {
        Update: {
          TableName: process.env.TICKET_TABLE!,
          Key: ticketKey(queueId, ticketId),
          ConditionExpression: "#status = :waiting AND ticketId = :id AND #number = :number",
          UpdateExpression: "SET #status = :called",
          ExpressionAttributeNames: { "#status": "status", "#number": "number" },
          ExpressionAttributeValues: {
            ":waiting": "WAITING", ":called": "CALLED", ":id": ticketId, ":number": number,
          },
        },
      },
      {
        Delete: {
          TableName: process.env.WAITING_TABLE!,
          Key: waitingKey(queueId, number),
          ConditionExpression: "ticketId = :id",
          ExpressionAttributeValues: { ":id": ticketId },
        },
      },
    ],
  }));
}

export const next: Action = async (event) => {
  const queueId = event.pathParameters?.id;
  if (!queueId?.trim()) {
    return json(400, { code: "INVALID_REQUEST", message: "Queue ID is required." });
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { Item: queue } = await client.send(new GetCommand({
      TableName: process.env.QUEUE_TABLE!,
      Key: queueKey(queueId),
      ConsistentRead: true,
    }));
    if (!queue) return json(404, { code: "NOT_FOUND", message: "Queue not found." });
    if (queue.currentTicketId !== undefined) return conflict("The counter already has a called ticket.");

    const { Items } = await client.send(new QueryCommand(
      firstWaitingQuery(process.env.WAITING_TABLE!, queueId),
    ));
    const first = Items?.[0];
    if (!first) return conflict("No tickets are waiting.");
    const { ticketId, ticketNumber: number } = first;
    if (typeof ticketId !== "string" || !ticketId.trim() || typeof number !== "number") {
      throw new Error("Invalid waiting entry");
    }

    try {
      await claimTicket(queueId, ticketId, number);
    } catch (error) {
      // A cancellation or another operator may have won. Re-read both the slot and FIFO.
      if (isContention(error)) continue;
      throw error;
    }
    return json(200, {
      ticket: { queueId, ticketId, number, status: "CALLED", ahead: null },
    } satisfies TicketResponse);
  }

  return conflict("The queue changed. Please try again.");
};
