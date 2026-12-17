import { createHandler } from "../shared/http";
import { complete } from "./complete";
import { next } from "./next";
import { service } from "./service";

export const handler = createHandler("staff", {
  service,
  next,
  complete,
});
