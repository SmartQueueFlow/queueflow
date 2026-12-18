import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import type { Construct } from "constructs";

export function defineTicketTables(scope: Construct) {
  const partitionKey = { name: "queueId", type: AttributeType.STRING };

  const ticketTable = new Table(scope, "TicketsTable", {
    timeToLiveAttribute: "v2ExpiresAt",
    partitionKey,
    sortKey: { name: "recordKey", type: AttributeType.STRING },
    billingMode: BillingMode.PAY_PER_REQUEST,
  });

  // A base table supports strongly consistent queries for the oldest waiting ticket.
  const waitingTable = new Table(scope, "WaitingTable", {
    partitionKey,
    sortKey: { name: "ticketNumber", type: AttributeType.NUMBER },
    billingMode: BillingMode.PAY_PER_REQUEST,
  });

  return { ticketTable, waitingTable };
}
