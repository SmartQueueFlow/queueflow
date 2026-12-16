import { defineFunction } from "@aws-amplify/backend";

export const getQueues = defineFunction({
  name: "get-queues",
  entry: "./handler.ts",
  timeoutSeconds: 10,
});