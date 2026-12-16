import { defineFunction } from "@aws-amplify/backend";

export const customer = defineFunction({
  name: "customer",
  entry: "./handler.ts",
  timeoutSeconds: 10,
});
