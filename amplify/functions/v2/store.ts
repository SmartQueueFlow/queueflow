import {
  QueryCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { client, read } from "../customer/storage";
import { demand } from "./access";
import type { Counter, Page, Service, StaffProfile } from "../../../shared/v2";

export type Write = NonNullable<
  TransactWriteCommandInput["TransactItems"]
>[number];
export const table = () => process.env.TICKET_TABLE!;
export const scope = () => "V2#" + (process.env.COMPANY_ID || "main");
export const key = (recordKey: string) => ({ queueId: scope(), recordKey });
export const serviceKey = (id: string) => "SERVICE#" + id;
export const counterKey = (sid: string, id = "") => "COUNTER#" + sid + "#" + id;
export const staffKey = (sub: string) => "STAFF#" + sub;
export const fifo = (id: string) => scope() + "#" + id;

export async function get<T>(id: string) {
  const row = await read<{ data: T }>(table(), key(id));
  return row?.data;
}
export async function required<T>(id: string) {
  const data = await get<T>(id);
  demand(data, "Record unavailable.", 404);
  return data;
}
export const service = (sid: string) => required<Service>(serviceKey(sid));
export const counter = (sid: string, id: string) =>
  required<Counter>(counterKey(sid, id));
export const staff = (sub: string) => required<StaffProfile>(staffKey(sub));

export async function page<T>(
  prefix: string,
  cursor?: string,
): Promise<Page<T>> {
  demand(!cursor || /^[\w-]{1,100}$/.test(cursor), "Invalid cursor.");
  const result = await client.send(
    new QueryCommand({
      TableName: table(),
      ConsistentRead: true,
      KeyConditionExpression:
        "queueId = :company AND begins_with(recordKey, :prefix)",
      ExpressionAttributeValues: { ":company": scope(), ":prefix": prefix },
      Limit: 25,
      ExclusiveStartKey: cursor ? key(prefix + cursor) : undefined,
    }),
  );
  return {
    items: (result.Items ?? []).map((row) => row.data as T),
    cursor: result.LastEvaluatedKey?.recordKey.slice(prefix.length),
  };
}
// Every v2 writer increments the same revision it tested. A Put replaces a complete
// snapshot. Never combine a check and a second action against that same key.
function condition(previous: number) {
  return previous === 0
    ? { ConditionExpression: "attribute_not_exists(recordKey)" }
    : {
        ConditionExpression: "revision = :previous",
        ExpressionAttributeValues: { ":previous": previous },
      };
}
export function put(
  id: string,
  data: object,
  previous = 0,
  v2ExpiresAt?: number,
): Write {
  return {
    Put: {
      TableName: table(),
      Item: {
        ...key(id),
        revision: previous + 1,
        data,
        ...(v2ExpiresAt && { v2ExpiresAt }),
      },
      ...condition(previous),
    },
  };
}
export function save<T extends { version: number }>(
  id: string,
  data: T,
): Write {
  return put(id, { ...data, version: data.version + 1 }, data.version);
}
export function check(id: string, version: number): Write {
  return {
    ConditionCheck: { TableName: table(), Key: key(id), ...condition(version) },
  };
}
export function remove(id: string, version: number): Write {
  return {
    Delete: { TableName: table(), Key: key(id), ...condition(version) },
  };
}
export const commit = (writes: Write[]) =>
  client.send(new TransactWriteCommand({ TransactItems: writes }));
