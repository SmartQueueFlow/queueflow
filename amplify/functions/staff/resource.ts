import { defineFunction } from "@aws-amplify/backend";

export const staff = defineFunction({
  name: "staff",
  entry: "./handler.ts",
  timeoutSeconds: 10,
});
