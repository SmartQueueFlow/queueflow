import { createHandler, notImplemented } from "../shared/http";

export const handler = createHandler("staff", {
  service: notImplemented,
  next: notImplemented,
  complete: notImplemented,
});
