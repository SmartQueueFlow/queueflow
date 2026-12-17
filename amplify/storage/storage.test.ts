import { Stack } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { expect, test } from "vitest";
import { activeKey, firstWaitingQuery, latestKey, queueKey, ticketKey, waitingKey } from "./keys";
import { defineTicketTables } from "./tables";

test("ticket storage uses queue partitions and a numeric FIFO sort key", () => {
  const stack = new Stack();
  defineTicketTables(stack);
  const template = Template.fromStack(stack);
  template.resourceCountIs("AWS::DynamoDB::Table", 2);

  for (const [sortKey, type] of [["recordKey", "S"], ["ticketNumber", "N"]]) {
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [
        { AttributeName: "queueId", AttributeType: "S" },
        { AttributeName: sortKey, AttributeType: type },
      ],
      KeySchema: [
        { AttributeName: "queueId", KeyType: "HASH" },
        { AttributeName: sortKey, KeyType: "RANGE" },
      ],
    });
  }
}, 30_000);

test("metadata keeps the original key and ticket records cannot collide with user pointers", () => {
  expect(queueKey("q1")).toEqual({ queueId: "q1" });
  expect(ticketKey("q1", "abc")).toEqual({ queueId: "q1", recordKey: "TICKET#abc" });
  expect(activeKey("q1", "abc")).toEqual({ queueId: "q1", recordKey: "ACTIVE#abc" });
  expect(latestKey("q1", "abc")).toEqual({ queueId: "q1", recordKey: "LATEST#abc" });
  expect(activeKey("q1", "abc")).not.toEqual(activeKey("q2", "abc"));
  expect(activeKey("q1", "abc")).not.toEqual(activeKey("q1", "xyz"));
});

test("FIFO reads the first number directly from one queue with strong consistency", () => {
  expect(waitingKey("q1", 10)).toEqual({ queueId: "q1", ticketNumber: 10 });
  expect(firstWaitingQuery("waiting", "q1")).toEqual({
    TableName: "waiting",
    KeyConditionExpression: "queueId = :queueId",
    ExpressionAttributeValues: { ":queueId": "q1" },
    ConsistentRead: true,
    ScanIndexForward: true,
    Limit: 1,
  });
});

test("FIFO keys reject invalid or imprecise ticket numbers", () => {
  for (const number of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => waitingKey("q1", number)).toThrow(RangeError);
  }
});
