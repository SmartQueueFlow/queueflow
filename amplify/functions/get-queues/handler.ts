import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
  ScanCommand,
  type ScanCommandInput,
} from "@aws-sdk/lib-dynamodb";
import type { ListQueuesResponse, Queue, QueueResponse } from "../../../shared/queue";
import { queueKey, type QueueRecord } from "../../storage/keys";
import { createHandler, json, notImplemented, type Request } from "../shared/http";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({})
);

function readName(body: Request["body"]) {
  let name: unknown;
  try {
    name = JSON.parse(body ?? "null")?.name;
  } catch {
    return;
  }
  if (typeof name === "string") return name.trim();
}

async function createQueue(event: Request) {
  const name = readName(event.body);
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
  updateQueue: notImplemented,
});
