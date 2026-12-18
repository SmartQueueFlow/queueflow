import { defineFunction } from "@aws-amplify/backend";
export const directory = defineFunction({
  name: "staff-directory",
  entry: "./directory.ts",
  timeoutSeconds: 20,
  logging: { retention: "2 weeks" },
});
