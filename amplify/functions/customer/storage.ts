import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { ticketKey, type TicketRecord } from "../../storage/keys";

export const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export async function read<T>(table: string, key: Record<string, string>): Promise<T | undefined> {
  const { Item } = await client.send(
    new GetCommand({
      TableName: table,
      Key: key,
      ConsistentRead: true,
    }),
  );
  return Item as T | undefined;
}

export async function readOwnedTicket(queueId: string, sub: string, ticketId: string) {
  const ticket = await read<TicketRecord>(process.env.TICKET_TABLE!, ticketKey(queueId, ticketId));
  if (
    ticket &&
    ticket.ownerSub === sub &&
    ticket.queueId === queueId &&
    ticket.ticketId === ticketId
  ) {
    return ticket;
  }
}
