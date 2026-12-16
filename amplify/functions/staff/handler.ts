import { createHandler, notImplemented } from "../shared/http";
import { next } from "./next";

export const handler = createHandler("staff", {
  service: notImplemented,
  next,
  complete: notImplemented,
});
