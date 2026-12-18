import { defineFunction } from "@aws-amplify/backend";

export const customer = defineFunction({
  name: "customer",
  entry: "../v2/guest.ts",
  logging: { retention: "2 weeks" },
  timeoutSeconds: 15,
});
