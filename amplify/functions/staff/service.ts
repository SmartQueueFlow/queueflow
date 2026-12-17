import { GetCommand, QueryCommand, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import type { ApiError, GetServiceResponse } from "../../../shared/queue";
import { queueKey, ticketKey, waitingQuery } from "../../storage/keys";
import { json, type Action } from "../shared/http";
import { client } from "./storage";

async function countWaiting(queueId: string) {
  const query = waitingQuery(process.env.WAITING_TABLE!, queueId);
  let count = 0;
  let cursor: QueryCommandInput["ExclusiveStartKey"];
  do {
    const page = await client.send(new QueryCommand({
      ...query,
      Select: "COUNT",
      ExclusiveStartKey: cursor,
    }));
    count += page.Count ?? 0;
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length > 0);
  return count;
}

async function readCurrent(queueId: string, ticketId: string): Promise<GetServiceResponse["current"]> {
  const { Item: ticket } = await client.send(new GetCommand({
    TableName: process.env.TICKET_TABLE!,
    Key: ticketKey(queueId, ticketId),
    ConsistentRead: true,
    ProjectionExpression: "queueId, ticketId, #number, #status",
    ExpressionAttributeNames: { "#number": "number", "#status": "status" },
  }));
  if (!ticket || ticket.queueId !== queueId || ticket.ticketId !== ticketId) {
    throw new Error("Invalid current ticket");
  }
  // Completion can clear the slot between the queue and ticket reads.
  if (ticket.status === "COMPLETED") return null;
  if (ticket.status !== "CALLED" || !Number.isSafeInteger(ticket.number) || ticket.number < 1) {
    throw new Error("Invalid called ticket");
  }
  return { queueId, ticketId, number: ticket.number, status: "CALLED", ahead: null };
}

export const service: Action = async (event) => {
  const queueId = event.pathParameters?.id;
  if (!queueId?.trim()) {
    return json(400, { code: "INVALID_REQUEST", message: "Queue ID is required." } satisfies ApiError);
  }

  const { Item: queue } = await client.send(new GetCommand({
    TableName: process.env.QUEUE_TABLE!,
    Key: queueKey(queueId),
    ConsistentRead: true,
    ProjectionExpression: "queueId, currentTicketId",
  }));
  if (!queue) {
    return json(404, { code: "NOT_FOUND", message: "Queue not found." } satisfies ApiError);
  }

  const current = queue.currentTicketId ? await readCurrent(queueId, queue.currentTicketId) : null;
  const waitingCount = await countWaiting(queueId);
  return json(200, { current, waitingCount } satisfies GetServiceResponse);
};
