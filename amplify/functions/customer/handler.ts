import { createHandler, notImplemented } from "../shared/http";
import { join } from "./join";

export const handler = createHandler("customer", {
  join,
  getMine: notImplemented,
  cancel: notImplemented,
});
