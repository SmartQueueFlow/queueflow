import { defineFunction } from "@aws-amplify/backend";

export const staff = defineFunction({
  name: "staff",
  entry: "../v2/desk.ts",
  logging: { retention: "2 weeks" },
  timeoutSeconds: 15,
});
