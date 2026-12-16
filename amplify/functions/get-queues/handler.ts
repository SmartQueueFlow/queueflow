import type { APIGatewayProxyResult } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  ScanCommand,
} from "@aws-sdk/lib-dynamodb";
import { requireUser, type GatewayRequest } from "../shared/auth";

const client = DynamoDBDocumentClient.from(
  new DynamoDBClient({})
);

export const handler = async (event: GatewayRequest): Promise<APIGatewayProxyResult> => {
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "http://localhost:5173",
  };

  const user = requireUser(event);
  if ("statusCode" in user) {
    return {
      statusCode: user.statusCode,
      headers,
      body: JSON.stringify(user.error),
    };
  }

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
