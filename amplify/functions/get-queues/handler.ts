import { randomUUID } from "node:crypto";
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  ScanCommand,
  UpdateCommand,
  type ScanCommandInput,
} from "@aws-sdk/lib-dynamodb";
import type { ListQueuesResponse, Queue, QueueResponse } from "../../../shared/queue";
import { queueKey, type QueueRecord } from "../../storage/keys";
import { createHandler, json, type Request } from "../shared/http";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({})
);

function readField(body: Request["body"], field: "name" | "status"): unknown {
  try {
    return JSON.parse(body ?? "null")?.[field];
  } catch {
    return undefined;
  }
}

async function createQueue(event: Request) {
  const input = readField(event.body, "name");
  const name = typeof input === "string" ? input.trim() : "";
  if (!name || [...name].length > 80) {
    return json(400, {
      code: "INVALID_REQUEST",
      message: "Queue name must contain 1–80 characters.",
    });
  }

  const queue: Queue = { id: randomUUID(), name, status: "OPEN" };
  const item: QueueRecord = {
    ...queueKey(queue.id),
    name: queue.name,
    status: queue.status,
    lastNumber: 0,
    version: 0,
  };
  await client.send(new PutCommand({
    TableName: process.env.QUEUE_TABLE!,
    Item: item,
    ConditionExpression: "attribute_not_exists(queueId)",
  }));
  return json(201, { queue } satisfies QueueResponse);
}

async function updateQueue(event: Request) {
  const id = event.pathParameters?.id;
  if (!id?.trim()) {
    return json(400, { code: "INVALID_REQUEST", message: "Queue ID is required." });
  }
  const status = readField(event.body, "status");
  if (status !== "OPEN" && status !== "PAUSED") {
    return json(400, { code: "INVALID_REQUEST", message: "Status must be OPEN or PAUSED." });
  }

  let name: unknown;
  try {
    const result = await client.send(new UpdateCommand({
      TableName: process.env.QUEUE_TABLE!,
      Key: queueKey(id),
      ConditionExpression: "attribute_exists(queueId) AND #status = :previous",
      UpdateExpression: "SET #status = :status ADD #version :one",
      ExpressionAttributeNames: { "#status": "status", "#version": "version" },
      ExpressionAttributeValues: {
        ":previous": status === "OPEN" ? "PAUSED" : "OPEN",
        ":status": status,
        ":one": 1,
      },
      ReturnValues: "ALL_NEW",
      ReturnValuesOnConditionCheckFailure: "ALL_OLD",
    }));
    name = result.Attributes?.name;
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
    if (!error.Item) {
      return json(404, { code: "NOT_FOUND", message: "Queue not found." });
    }
    // A repeat is a no-op. DynamoDB returns the old item in wire format on failure.
    if (error.Item.status?.S !== status) throw error;
    name = error.Item.name?.S;
  }

  if (typeof name !== "string" || !name.trim()) throw new Error("Invalid queue name");
  return json(200, { queue: { id, name, status } } satisfies QueueResponse);
}

async function listQueues() {
  const queues: Queue[] = [];
  let cursor: ScanCommandInput["ExclusiveStartKey"];
  try {
    do {
      const page = await client.send(new ScanCommand({
        TableName: process.env.QUEUE_TABLE!,
        ProjectionExpression: "queueId, #name, #status",
        ExpressionAttributeNames: { "#name": "name", "#status": "status" },
        ExclusiveStartKey: cursor,
      }));
      for (const { queueId, name, status } of page.Items ?? []) {
        // Incomplete legacy rows have no reliable public summary.
        if (typeof queueId !== "string" || !queueId.trim()) continue;
        if (typeof name !== "string" || !name.trim()) continue;
        if (status !== "OPEN" && status !== "PAUSED") continue;
        queues.push({ id: queueId, name, status });
      }
      cursor = page.LastEvaluatedKey;
    } while (cursor && Object.keys(cursor).length > 0);

    return json(200, { queues } satisfies ListQueuesResponse);
  } catch {
    return json(500, { message: "Failed to retrieve queues" });
  }
}

export const handler = createHandler("queue", {
  listQueues,
  createQueue,
  updateQueue,
});
