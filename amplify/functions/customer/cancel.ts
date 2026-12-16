import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import type { ApiError, TicketResponse } from "../../../shared/queue";
import { activeKey, ticketKey, waitingKey, type TicketRecord } from "../../storage/keys";
import { json, type Action } from "../shared/http";
import { client, isContention, read } from "./storage";

function conflict() {
  return json(409, {
    code: "CONFLICT",
    message: "Ticket is no longer waiting.",
  } satisfies ApiError);
}

export const cancel: Action = async (event, { sub }) => {
  const { id: queueId, ticketId } = event.pathParameters ?? {};
  if (!queueId?.trim() || !ticketId?.trim()) {
    return json(400, {
      code: "INVALID_REQUEST",
      message: "Queue ID and ticket ID are required.",
    } satisfies ApiError);
  }

  const tickets = process.env.TICKET_TABLE!;
  const key = ticketKey(queueId, ticketId);
  const ticket = await read<TicketRecord>(tickets, key);
  if (!ticket || ticket.queueId !== queueId || ticket.ticketId !== ticketId) {
    return json(404, { code: "NOT_FOUND", message: "Ticket not found." } satisfies ApiError);
  }
  if (ticket.ownerSub !== sub) {
    return json(403, {
      code: "FORBIDDEN",
      message: "Only the ticket owner can cancel it.",
    } satisfies ApiError);
  }
  if (ticket.status !== "WAITING") return conflict();

  const { number } = ticket;
  // Recheck the read at commit time. Leave the latest pointer intact for recovery.
  try {
    await client.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: tickets,
              Key: key,
              ConditionExpression:
                "ownerSub = :sub AND #status = :waiting AND ticketId = :id AND #number = :number",
              UpdateExpression: "SET #status = :cancelled",
              ExpressionAttributeNames: { "#status": "status", "#number": "number" },
              ExpressionAttributeValues: {
                ":sub": sub,
                ":waiting": "WAITING",
                ":id": ticketId,
                ":number": number,
                ":cancelled": "CANCELLED",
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
          {
            Delete: {
              TableName: tickets,
              Key: activeKey(queueId, sub),
              ConditionExpression: "ticketId = :id",
              ExpressionAttributeValues: { ":id": ticketId },
            },
          },
        ],
      }),
    );
  } catch (error) {
    if (isContention(error)) return conflict();
    throw error;
  }

  return json(200, {
    ticket: { queueId, ticketId, number, status: "CANCELLED", ahead: null },
  } satisfies TicketResponse);
};
