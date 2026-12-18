import { QueryCommand, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import type { ApiError, GetMyTicketResponse, Ticket } from "../../../shared/queue";
import { activeKey, latestKey, queueKey } from "../../storage/keys";
import { json, type Action } from "../shared/http";
import { client, read, readOwnedTicket } from "./storage";

async function findTicket(queueId: string, sub: string) {
  const table = process.env.TICKET_TABLE!;
  const active = await read<{ ticketId: string }>(table, activeKey(queueId, sub));
  if (active) {
    const ticket = await readOwnedTicket(queueId, sub, active.ticketId);
    if (ticket?.status === "WAITING" || ticket?.status === "CALLED") return ticket;
  }

  // A completion or cancellation can release the lock between the two reads.
  const latest = await read<{ ticketId: string }>(table, latestKey(queueId, sub));
  if (latest) return readOwnedTicket(queueId, sub, latest.ticketId);
}

export async function countAhead(queueId: string, ticketNumber: number) {
  // The FIFO table contains only waiting tickets. Numbers can have gaps.
  let ahead = 0;
  let cursor: QueryCommandInput["ExclusiveStartKey"];
  do {
    const page = await client.send(
      new QueryCommand({
        TableName: process.env.WAITING_TABLE!,
        ConsistentRead: true,
        Select: "COUNT",
        KeyConditionExpression: "queueId = :queueId AND ticketNumber < :number",
        ExpressionAttributeValues: { ":queueId": queueId, ":number": ticketNumber },
        ExclusiveStartKey: cursor,
      }),
    );
    ahead += page.Count ?? 0;
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length > 0);
  return ahead;
}

export const getMine: Action = async (event, { sub }) => {
  const queueId = event.pathParameters?.id;
  if (!queueId?.trim()) {
    return json(400, {
      code: "INVALID_REQUEST",
      message: "Queue ID is required.",
    } satisfies ApiError);
  }

  const queue = await read(process.env.QUEUE_TABLE!, queueKey(queueId));
  if (!queue) {
    return json(404, { code: "NOT_FOUND", message: "Queue not found." } satisfies ApiError);
  }

  const record = await findTicket(queueId, sub);
  if (!record) return json(200, { ticket: null } satisfies GetMyTicketResponse);

  const { ticketId, number, status } = record;
  const ticket: Ticket =
    status === "WAITING"
      ? { ticketId, queueId, number, status, ahead: await countAhead(queueId, number) }
      : { ticketId, queueId, number, status, ahead: null };
  return json(200, { ticket } satisfies GetMyTicketResponse);
};
