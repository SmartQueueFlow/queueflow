import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { ticketKey, type TicketRecord } from "../../storage/keys";

export const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });

export function isContention(error: unknown) {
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
