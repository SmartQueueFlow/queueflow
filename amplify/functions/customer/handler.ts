import { createHandler, notImplemented } from "../shared/http";

export const handler = createHandler("customer", {
  join: notImplemented,
  getMine: notImplemented,
  cancel: notImplemented,
});
