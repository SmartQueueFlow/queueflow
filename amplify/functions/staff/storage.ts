import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

export const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export function isContention(error: unknown) {
  if (!(error instanceof Error)) return false;
  if (error.name === "TransactionConflictException") return true;
  if (error.name !== "TransactionCanceledException") return false;
  const reasons = "CancellationReasons" in error && error.CancellationReasons;
  return !Array.isArray(reasons) || reasons.every(({ Code }) =>
    Code === "None" || Code === "ConditionalCheckFailed" || Code === "TransactionConflict"
  );
}
