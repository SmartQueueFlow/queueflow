import { readFileSync } from "node:fs";
import { ScanCommand, type ScanCommandInput } from "@aws-sdk/lib-dynamodb";
import {
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { client } from "../amplify/functions/customer/storage";
import {
  migration,
  reconcile,
  backfill,
  type Inventory,
  type Row,
} from "../amplify/functions/v2/migration";
import { commit, scope, staffKey } from "../amplify/functions/v2/store";
import type { QueueRecord } from "../amplify/storage/keys";

const args = process.argv.slice(2);
const { QUEUE_TABLE, TICKET_TABLE, WAITING_TABLE, USER_POOL_ID } = process.env;
async function scan<T>(TableName: string) {
  let cursor: ScanCommandInput["ExclusiveStartKey"];
  const rows: T[] = [];
  do {
    const response = await client.send(
      new ScanCommand({
        TableName,
        ConsistentRead: true,
        ExclusiveStartKey: cursor,
      }),
    );
    rows.push(...((response.Items ?? []) as T[]));
    cursor = response.LastEvaluatedKey;
  } while (cursor);
  return rows;
}
async function inventory(): Promise<Inventory> {
  if (args[0] === "--fixture" && args.length === 2)
    return JSON.parse(readFileSync(args[1], "utf8"));
  if (
    args[0] !== "--aws" ||
    !QUEUE_TABLE ||
    !TICKET_TABLE ||
    !WAITING_TABLE ||
    scope() !== "V2#main"
  )
    throw Error("Provide --fixture FILE or --aws with all three table names.");
  return {
    queues: await scan<QueueRecord>(QUEUE_TABLE),
    tickets: await scan<Row>(TICKET_TABLE),
    waiting: await scan<Row>(WAITING_TABLE),
  };
}
const data = await inventory();
const { report, batches } = migration(data);
const issues = reconcile(data);
if (args.includes("--staff")) {
  if (!USER_POOL_ID || args[0] !== "--aws")
    throw Error("Staff backfill requires AWS and USER_POOL_ID.");
  const people = JSON.parse(
    readFileSync(args[args.indexOf("--staff") + 1], "utf8"),
  );
  const cognito = new CognitoIdentityProviderClient({});
  const keys = new Set<string>();
  for (const { sub, displayName, workEmail, employeeCode } of people) {
    if (
      !/^[\w-]{1,100}$/.test(sub) ||
      !displayName?.trim() ||
      displayName.length > 80 ||
      !/^[A-Z0-9_-]{1,32}$/.test(employeeCode) ||
      workEmail !== workEmail.toLowerCase()
    )
      throw Error("Invalid staff manifest.");
    const input = { UserPoolId: USER_POOL_ID, Username: workEmail };
    const user = await cognito.send(new AdminGetUserCommand(input));
    const groups = await cognito.send(
      new AdminListGroupsForUserCommand({ ...input, Username: user.Username }),
    );
    if (
      !user.Enabled ||
      groups.NextToken ||
      groups.Groups?.length !== 1 ||
      groups.Groups[0].GroupName !== "Staff" ||
      !user.UserAttributes?.some((a) => a.Name === "sub" && a.Value === sub)
    )
      throw Error("Staff identity not verified.");
    const existing = data.tickets.find(
      (r) => r.queueId === scope() && r.recordKey === staffKey(sub),
    );
    if (
      existing &&
      existing.data.employeeCode === employeeCode &&
      existing.data.workEmail === workEmail
    )
      continue;
    const writes = backfill({
      sub,
      displayName,
      workEmail,
      employeeCode,
      login: workEmail,
      version: 1,
      status: "ACTIVE",
    });
    for (const w of writes) {
      const k = w.Put!.Item!.recordKey;
      if (
        keys.has(k) ||
        data.tickets.some((r) => r.queueId === scope() && r.recordKey === k)
      )
        throw Error("Staff mapping conflict.");
      keys.add(k);
    }
    batches.push(writes);
  }
}
console.log(
  JSON.stringify({ ...report, issues, transactions: batches.length }, null, 2),
);
if (issues.length || report.blockers.length) process.exitCode = 1;
else if (args.includes("--apply")) {
  if (
    args[0] !== "--aws" ||
    !TICKET_TABLE ||
    args[args.indexOf("--apply") + 1] !== TICKET_TABLE
  )
    throw Error("Specify the exact destination table after --apply.");
  for (const writes of batches) await commit(writes);
  console.log(
    "Conditional inserts finished. Repeat the dry run and verify zero transactions.",
  );
}
