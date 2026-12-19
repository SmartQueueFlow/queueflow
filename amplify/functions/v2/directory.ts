import { randomBytes, randomUUID } from "node:crypto";
import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminGetUserCommand,
  AdminAddUserToGroupCommand,
  AdminListGroupsForUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminUserGlobalSignOutCommand,
  AdminResetUserPasswordCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import type { StaffProfile } from "../../../shared/v2";
import { Fault, demand } from "./access";
import {
  conflict,
  digest,
  expiry,
  fields,
  proxy,
  str,
  type Context,
  type Handler,
} from "./http";
import {
  check,
  commit,
  counter,
  counterKey,
  get,
  page,
  put,
  save,
  staff,
  staffKey,
  type Write,
} from "./store";
import { isContention } from "../customer/storage";

const pool = new CognitoIdentityProviderClient({ maxAttempts: 1 });
const target = (Username: string) => ({
  Username,
  UserPoolId: process.env.USER_POOL_ID!,
});
async function lookup(login: string) {
  try {
    const user = await pool.send(new AdminGetUserCommand(target(login)));
    const attrs = Object.fromEntries(
      (user.UserAttributes ?? []).map((a) => [a.Name, a.Value]),
    );
    demand(attrs.sub && user.Username, "Cannot verify this identity.", 403);
    const result = await pool.send(
      new AdminListGroupsForUserCommand(target(user.Username)),
    );
    const groups = result.Groups ?? [];
    demand(
      !result.NextToken && groups.every((g) => g.GroupName === "Staff"),
      "Protected identity.",
      403,
    );
    return {
      enabled: user.Enabled,
      sub: attrs.sub,
      marker: attrs.profile,
      username: user.Username,
      staff: groups.length === 1,
    };
  } catch (e) {
    if (e instanceof Error && e.name === "UserNotFoundException") return;
    throw e;
  }
}
function basics(body: Context["body"]) {
  const displayName = str(body.displayName);
  const phone = str(body.phone ?? "", 30, 0);
  demand(!phone || /^[+\d ().-]{5,30}$/.test(phone), "Check the phone number.");
  return { displayName, phone };
}
interface Pending {
  marker: string;
  version: number;
  code: string;
  state: "PENDING" | "FAILED" | "DONE";
  manual: boolean;
}
async function provision({ body }: Context) {
  fields(
    body,
    "displayName",
    "workEmail",
    "employeeCode",
    "phone",
    "manual",
    "temporaryPassword",
  );
  const workEmail = str(body.workEmail, 254).toLowerCase(),
    employeeCode = str(body.employeeCode, 32).toUpperCase();
  const info = basics(body);
  demand(
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(workEmail) &&
      /^[A-Z0-9_-]+$/.test(employeeCode),
    "Check work email and employee code.",
  );
  const manual = body.manual === true;
  const password =
    body.temporaryPassword || randomBytes(24).toString("base64url") + "!Aa1";
  demand(
    typeof password === "string" && /^\S{12,128}$/.test(password),
    "Use 12–128 characters without spaces.",
  );
  const key = "INVITE#" + digest(workEmail),
    codeKey = "CODE#" + employeeCode;
  let pending = await get<Pending>(key);
  if (!pending) {
    conflict(
      !(await lookup(workEmail)) && !(await get(codeKey)),
      "Email or employee code already in use.",
    );
    pending = {
      marker: randomUUID(),
      version: 1,
      state: "PENDING",
      code: employeeCode,
      manual,
    };
    await commit([put(key, pending), put(codeKey, { key })]);
  }
  conflict(
    pending.state !== "DONE" &&
      pending.code === employeeCode &&
      manual === pending.manual,
    "Already registered or pending with different details.",
  );
  let created = false;
  try {
    let user = await lookup(workEmail);
    if (!user) {
      await pool.send(
        new AdminCreateUserCommand({
          ...target(workEmail),
          DesiredDeliveryMediums: ["EMAIL"],
          MessageAction: manual ? "SUPPRESS" : undefined,
          TemporaryPassword: password,
          UserAttributes: [
            { Name: "email", Value: workEmail },
            { Name: "email_verified", Value: "true" },
            { Name: "profile", Value: pending.marker },
          ],
        }),
      );
      created = true;
      user = await lookup(workEmail);
    }
    conflict(
      user && user.marker === pending.marker,
      "Identity does not match this invitation.",
    );
    if (!user.staff)
      await pool.send(
        new AdminAddUserToGroupCommand({
          ...target(user.username),
          GroupName: "Staff",
        }),
      );
    const profile: StaffProfile = {
      ...info,
      employeeCode,
      sub: user.sub,
      login: workEmail,
      workEmail,
      status: "ACTIVE",
      version: 1,
    };
    return {
      data: { sub: user.sub },
      once: created && manual ? { temporaryPassword: password } : undefined,
      writes: [
        put(staffKey(user.sub), profile),
        save(key, { ...pending, state: "DONE" }),
      ],
    };
  } catch (e) {
    await commit([save(key, { ...pending, state: "FAILED" })]);
    if (e instanceof Fault || isContention(e)) throw e;
    throw new Fault(
      409,
      "Provisioning incomplete. Retry the same email, code and delivery option. Check Cognito if it persists.",
    );
  }
}
async function suspend(p: StaffProfile, disabled: boolean) {
  const writes: Write[] = [];
  if (p.assignedCounterId && p.assignedServiceId) {
    const sid = p.assignedServiceId,
      cid = p.assignedCounterId;
    const c = await counter(sid, cid);
    conflict(c.assignedStaffSub === p.sub);
    writes.push(
      save(counterKey(sid, cid), {
        ...c,
        status: "PAUSED",
        suspended: disabled,
      }),
    );
  }
  return writes;
}
export const directory: Handler = async (ctx) => {
  const { action, body, params, query } = ctx;
  if (action === "listStaff")
    return { data: await page<StaffProfile>("STAFF#", query.cursor) };
  if (action === "createStaff") return provision(ctx);
  const p: StaffProfile & { syncUntil?: number } = await staff(params.sub);
  if (action === "person") return { data: p };
  const key = staffKey(p.sub);
  conflict(p.status !== "ARCHIVED");
  conflict(
    !p.syncUntil || p.syncUntil <= expiry(0),
    "Account change in progress. Refresh in 30 seconds.",
  );
  fields(
    body,
    "version",
    ...(action === "editStaff" ? ["displayName", "phone", "status"] : []),
  );
  const removing = action === "removeStaff",
    disabling = removing || body.status === "DISABLED";
  if (removing)
    conflict(
      !p.assignedCounterId,
      "Pause and release or replace this employee before removal.",
    );
  conflict(
    body.version === p.version ||
      (disabling && p.status === "DISABLED" && body.version === p.version - 1),
  );
  const user = await lookup(p.login);
  demand(
    user?.staff && user.sub === p.sub,
    "Protected or mismatched identity.",
    403,
  );
  const input = target(user.username);
  const data = { sub: p.sub };
  if (action === "reset") {
    conflict(p.status === "ACTIVE");
    // Cognito does not offer a client token for reset emails. Reserve the send
    // before calling it, so an ambiguous delivery never triggers a second email.
    const resetKey = "RESET#" + ctx.actor + "#" + ctx.request;
    const reset = await get<{ hash: string }>(resetKey);
    conflict(
      !reset,
      reset && reset.hash !== ctx.hash
        ? "Request key reused for different input."
        : "Reset delivery unconfirmed. Check the inbox before requesting another.",
    );
    await commit([
      check(key, p.version),
      put(resetKey, { hash: ctx.hash }, 0, expiry()),
    ]);
    await pool.send(new AdminResetUserPasswordCommand(input));
    return { data };
  }
  if (disabling || body.status === "ACTIVE") {
    // The lease outlasts the Lambda timeout. Racing admins cannot send
    // conflicting enable/disable requests. Failed steps leave access denied.
    if (!disabling) conflict(p.status === "DISABLED");
    await commit([
      ...(p.status === "ACTIVE" ? await suspend(p, true) : []),
      save(key, { ...p, status: "DISABLED", syncUntil: expiry(30) }),
    ]);
    const paused = {
      ...p,
      status: "DISABLED" as const,
      version: p.version + 1,
      syncUntil: undefined,
    };
    try {
      if (disabling) {
        if (user.enabled !== false)
          await pool.send(new AdminUserGlobalSignOutCommand(input));
        await pool.send(new AdminDisableUserCommand(input));
      } else await pool.send(new AdminEnableUserCommand(input));
    } catch {
      throw new Fault(
        409,
        "Access remains blocked. Refresh in 30 seconds and retry the account change.",
      );
    }
    const status = removing ? "ARCHIVED" : disabling ? "DISABLED" : "ACTIVE";
    return {
      data,
      writes: [
        ...(!disabling ? await suspend(paused, false) : []),
        save(key, { ...paused, status }),
      ],
    };
  }
  demand(body.status === undefined);
  return { data, writes: [save(key, { ...p, ...basics({ ...p, ...body }) })] };
};
export const handler = proxy("directory", directory);
