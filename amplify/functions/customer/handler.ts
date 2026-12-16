import { createHandler } from "../shared/http";
import { cancel } from "./cancel";
import { getMine } from "./getMine";
import { join } from "./join";

export const handler = createHandler("customer", {
  join,
  getMine,
  cancel,
});
