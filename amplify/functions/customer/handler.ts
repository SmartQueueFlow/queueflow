import { createHandler, notImplemented } from "../shared/http";
import { getMine } from "./getMine";
import { join } from "./join";

export const handler = createHandler("customer", {
  join,
  getMine,
  cancel: notImplemented,
});
