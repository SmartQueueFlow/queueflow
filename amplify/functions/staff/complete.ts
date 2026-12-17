import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import type { ApiError, TicketResponse } from "../../../shared/queue";
import { activeKey, queueKey, ticketKey } from "../../storage/keys";
import { json, type Action } from "../shared/http";
import { client, isContention } from "./storage";

function conflict() {
  return json(409, {
    code: "CONFLICT",
    message: "Ticket is not the current called ticket.",
  } satisfies ApiError);
}

export const complete: Action = async (event) => {
  const { id: queueId, ticketId } = event.pathParameters ?? {};
  if (!queueId?.trim() || !ticketId?.trim()) {
    return json(400, {
      code: "INVALID_REQUEST",
      message: "Queue ID and ticket ID are required.",
    } satisfies ApiError);
  }

  const tickets = process.env.TICKET_TABLE!;
  const key = ticketKey(queueId, ticketId);
  const { Item: ticket } = await client.send(
    new GetCommand({ TableName: tickets, Key: key, ConsistentRead: true }),
  );
  if (!ticket || ticket.queueId !== queueId || ticket.ticketId !== ticketId) {
    return json(404, { code: "NOT_FOUND", message: "Ticket not found." } satisfies ApiError);
  }
  if (ticket.status !== "CALLED") return conflict();

  const { ownerSub, number } = ticket;
  if (typeof ownerSub !== "string" || !ownerSub.trim() || !Number.isSafeInteger(number) || number < 1) {
    throw new Error("Invalid called ticket");
  }

  // Recheck the slot, ticket and lock at commit time. Keep LATEST for customer recovery.
  try {
    await client.send(new TransactWriteCommand({
      TransactItems: [
        {
          Update: {
            TableName: process.env.QUEUE_TABLE!,
            Key: queueKey(queueId),
            ConditionExpression: "currentTicketId = :id",
            UpdateExpression: "REMOVE currentTicketId ADD #version :one",
            ExpressionAttributeNames: { "#version": "version" },
            ExpressionAttributeValues: { ":id": ticketId, ":one": 1 },
          },
        },
        {
          Update: {
            TableName: tickets,
            Key: key,
            ConditionExpression:
              "#status = :called AND ticketId = :id AND ownerSub = :owner AND #number = :number",
            UpdateExpression: "SET #status = :completed",
            ExpressionAttributeNames: { "#status": "status", "#number": "number" },
            ExpressionAttributeValues: {
              ":called": "CALLED",
              ":id": ticketId,
              ":owner": ownerSub,
              ":number": number,
              ":completed": "COMPLETED",
            },
          },
        },
        {
          Delete: {
            TableName: tickets,
            Key: activeKey(queueId, ownerSub),
            ConditionExpression: "ticketId = :id",
            ExpressionAttributeValues: { ":id": ticketId },
          },
        },
      ],
    }));
  } catch (error) {
    if (isContention(error)) return conflict();
    throw error;
  }

  return json(200, {
    ticket: { queueId, ticketId, number, status: "COMPLETED", ahead: null },
  } satisfies TicketResponse);
};
