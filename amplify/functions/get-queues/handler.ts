import type { APIGatewayProxyHandler } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({})
);

export const handler: APIGatewayProxyHandler = async () => {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "http://localhost:5173",
  };

  try {
    const result = await client.send(
      new ScanCommand({
        TableName: process.env.QUEUE_TABLE!,
        Limit: 25,
      })
    );

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        message: "Queue Flow backend connected successfully!",
        queues: result.Items ?? [],
      }),
    };
  } catch (error) {
    console.error("Failed to retrieve queues", error);

    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        message: "Failed to retrieve queues",
      }),
    };
  }
};