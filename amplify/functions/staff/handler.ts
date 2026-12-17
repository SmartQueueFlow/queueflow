import { createHandler, notImplemented } from "../shared/http";
import { complete } from "./complete";
import { next } from "./next";

export const handler = createHandler("staff", {
  service: notImplemented,
  next,
  complete,
});
