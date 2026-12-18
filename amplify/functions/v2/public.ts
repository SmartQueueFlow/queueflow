import { estimate, history, serviceStats } from "./eta";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { client } from "../customer/storage";
import type {
  Counter,
  Service,
  PublicService,
  StaffProfile,
} from "../../../shared/v2";
import { demand, Fault } from "./access";
import { digest, expiry } from "./http";
import {
  counterKey,
  get,
  key,
  page,
  required,
  service,
  staffKey,
  table,
} from "./store";

export async function resolve(publicId: string) {
  const link = await required<{ serviceId: string }>("PUBLIC#" + publicId);
  const s = await service(link.serviceId);
  demand(
    s.publicServiceId === publicId && s.status !== "ARCHIVED",
    "Service unavailable.",
    404,
  );
  return s;
}
export function reason(s: Service, c: Counter) {
  if (s.status !== "OPEN")
    return s.status === "PAUSED" ? "Service paused" : "Service closed";
  if (c.suspended || !c.assignedStaffSub) return "No active employee";
  if (c.status !== "OPEN")
    return c.status === "PAUSED" ? "Counter paused" : "Counter closed";
}
export async function active(c: Counter) {
  if (!c.assignedStaffSub || c.suspended) return;
  const p = await get<StaffProfile>(staffKey(c.assignedStaffSub));
  if (
    p?.status === "ACTIVE" &&
    p.assignedServiceId === c.serviceId &&
    p.assignedCounterId === c.counterId
  )
    return p;
}
export async function overview(
  s: Service,
  cursor?: string,
): Promise<PublicService> {
  const rows = await page<Counter>(counterKey(s.serviceId), cursor);
  const shared = await history(serviceStats(s.serviceId));
  const counters = await Promise.all(
    rows.items
      .filter((c) => c.status !== "ARCHIVED")
      .sort((a, b) => a.ordinal - b.ordinal)
      .map(async (c) => ({
        counterId: c.counterId,
        label: c.label,
        waitingCount: c.waitingCount,
        unavailable: reason(s, c),
        estimate: await estimate(s, c, c.waitingCount, shared),
      })),
  );
  return {
    publicServiceId: s.publicServiceId,
    company: process.env.COMPANY_NAME || "Queue Flow",
    name: s.name,
    description: s.description,
    counters,
    cursor: rows.cursor,
  };
}
export async function limit(ip: string) {
  const minute = Math.floor(Date.now() / 60000);
  try {
    await client.send(
      new UpdateCommand({
        TableName: table(),
        Key: key("RATE#" + digest(ip + ":" + minute)),
        UpdateExpression: "SET v2ExpiresAt = :ttl ADD attempts :one",
        ConditionExpression:
          "attribute_not_exists(attempts) OR attempts < :max",
        ExpressionAttributeValues: {
          ":ttl": expiry(120),
          ":one": 1,
          ":max": 90,
        },
      }),
    );
  } catch (e) {
    if (e instanceof Error && e.name === "ConditionalCheckFailedException")
      throw new Fault(429, "Please wait a minute before retrying.");
    throw e;
  }
}
