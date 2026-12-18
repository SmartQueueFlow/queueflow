import { defineFunction } from "@aws-amplify/backend";

export const getQueues = defineFunction({
  name: "get-queues",
  entry: "../v2/work.ts",
  logging: { retention: "2 weeks" },
  timeoutSeconds: 15,
});