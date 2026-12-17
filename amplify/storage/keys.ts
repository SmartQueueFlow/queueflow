import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import type { Queue, Ticket } from "../../shared/queue";

export type QueueRecord = Omit<Queue, "id"> & {
  queueId: string;
  lastNumber: number;
  version: number;
  currentTicketId?: string;
};

export type TicketRecord = Omit<Ticket, "ahead"> & {
  recordKey: string;
  ownerSub: string;
};

export const queueKey = (queueId: string) => ({ queueId });

export const ticketKey = (queueId: string, ticketId: string) => ({
  queueId,
  recordKey: `TICKET#${ticketId}`,
});

export const activeKey = (queueId: string, sub: string) => ({
  queueId,
  recordKey: `ACTIVE#${sub}`,
});

export const latestKey = (queueId: string, sub: string) => ({
  queueId,
  recordKey: `LATEST#${sub}`,
});

export function waitingKey(queueId: string, ticketNumber: number) {
  if (!Number.isSafeInteger(ticketNumber) || ticketNumber < 1) {
    throw new RangeError("Ticket number must be a positive safe integer.");
  }
  return { queueId, ticketNumber };
}

export function waitingQuery(tableName: string, queueId: string): QueryCommandInput {
  return {
    TableName: tableName,
    KeyConditionExpression: "queueId = :queueId",
    ExpressionAttributeValues: { ":queueId": queueId },
    ConsistentRead: true,
    ScanIndexForward: true,
  };
}

export function firstWaitingQuery(tableName: string, queueId: string): QueryCommandInput {
  return { ...waitingQuery(tableName, queueId), Limit: 1 };
}
