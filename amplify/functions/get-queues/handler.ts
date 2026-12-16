import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { createHandler, json, notImplemented } from "../shared/http";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({})
);

async function listQueues() {
  try {
    const result = await client.send(
      new ScanCommand({
        TableName: process.env.QUEUE_TABLE!,
        Limit: 25,
      })
    );

    return json(200, {
      message: "Queue Flow backend connected successfully!",
      queues: result.Items ?? [],
    });
  } catch {
    return json(500, { message: "Failed to retrieve queues" });
  }
}

export const handler = createHandler("queue", {
  listQueues,
  createQueue: notImplemented,
  updateQueue: notImplemented,
});
