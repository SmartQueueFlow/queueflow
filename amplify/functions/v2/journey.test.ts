import { handler as desk } from "./desk";
import { test, expect, beforeEach, vi } from "vitest";
import type { APIGatewayProxyEvent } from "aws-lambda";
import {
  GetCommand,
  QueryCommand,
  UpdateCommand,
  TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { client } from "../customer/storage";
import { handler as guest } from "./guest";
import { handler as work } from "./work";
import { endpoints, type Endpoint } from "./routes";
import { key, staffKey } from "./store";
import { randomUUID } from "node:crypto";

type Row = Record<string, any>;
const rows = new Map<string, Row>();
const address = (row: Row) =>
  row.queueId + ":" + (row.recordKey ?? row.ticketNumber);
const read = (id: string) => rows.get(address(key(id)))?.data;
const seed = (id: string, data: Row) =>
  rows.set(address(key(id)), { ...key(id), data, revision: data.version ?? 1 });
function transaction(command: TransactWriteCommand) {
  const keys = new Set<string>();
  const changes: (() => void)[] = [];
  for (const write of command.input.TransactItems!) {
    const op = write.Put ?? write.ConditionCheck ?? write.Delete!;
    const row =
      write.Put?.Item ?? write.ConditionCheck?.Key ?? write.Delete!.Key!;
    const id = address(row),
      before = rows.get(id);
    expect(keys.has(id)).toBe(false);
    keys.add(id);
    const args = op.ExpressionAttributeValues;
    const ok = op.ConditionExpression?.startsWith("attribute_not_exists")
      ? !before
      : op.ConditionExpression === "revision = :previous"
        ? before?.revision === args![":previous"]
        : op.ConditionExpression === "ticketId = :ticket" &&
          before?.ticketId === args![":ticket"];
    if (!ok)
      throw Object.assign(Error(), { name: "TransactionConflictException" });
    if (write.Put)
      changes.push(() => rows.set(id, JSON.parse(JSON.stringify(row))));
    if (write.Delete) changes.push(() => rows.delete(id));
  }
  changes.forEach((fn) => fn());
}
const origin = "https://company.example";
beforeEach(() => {
  rows.clear();
  vi.stubEnv("QUEUE_ALLOWED_ORIGIN", origin);
  vi.spyOn(client, "send").mockImplementation(async (command: unknown) => {
    if (command instanceof GetCommand)
      return { Item: structuredClone(rows.get(address(command.input.Key!))) };
    if (command instanceof UpdateCommand) return {};
    if (command instanceof TransactWriteCommand) {
      transaction(command);
      return {};
    }
    if (command instanceof QueryCommand) {
      const args = command.input.ExpressionAttributeValues!;
      const Items = Array.from(rows.values())
        .filter(
          (r) =>
            r.queueId === args[":queueId"] &&
            r.ticketNumber < (args[":number"] ?? Infinity),
        )
        .sort((a, b) => a.ticketNumber - b.ticketNumber);
      return { Items, Count: Items.length };
    }
    throw Error();
  });
  seed("PUBLIC#link", { serviceId: "s" });
  seed("SERVICE#s", {
    version: 1,
    serviceId: "s",
    publicServiceId: "link",
    name: "Deposits",
    status: "OPEN",
    liveTickets: 0,
    defaultServiceSeconds: 300,
  });
  for (const cid of ["a", "b", "c"]) {
    seed("COUNTER#s#" + cid, {
      counterId: cid,
      label: cid,
      serviceId: "s",
      version: 1,
      ordinal: cid === "a" ? 1 : 2,
      assignedStaffSub: cid,
      status: "OPEN",
      lastNumber: 0,
      waitingCount: 0,
    });
    seed(staffKey(cid), {
      version: 1,
      sub: cid,
      status: "ACTIVE",
      assignedCounterId: cid,
      assignedServiceId: "s",
    });
  }
  return () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  };
});
async function call(
  action: Endpoint[2],
  body: Row = {},
  params: Row = {},
  actor = "a",
  request: string = randomUUID(),
  role = "Admin",
) {
  const [httpMethod, resource, , , target] = endpoints.find(
    (e) => e[2] === action,
  )!;
  const event = {
    httpMethod,
    resource,
    headers: {
      origin,
      "X-Guest-Token": actor.repeat(64),
      "Idempotency-Key": request,
    },
    pathParameters: { publicId: "link", ...params },
    body: JSON.stringify(body),
    requestContext: {
      authorizer: { claims: { sub: actor, "cognito:groups": role } },
    },
  } as unknown as APIGatewayProxyEvent;
  const result = await (
    target === "guest" ? guest : target === "desk" ? desk : work
  )(event);
  return { status: result.statusCode, ...JSON.parse(result.body) };
}
const join = (counterId: string, actor = "a") =>
  call("join", { counterId }, {}, actor);
const move = { sourceCounterId: "a", version: 1, targetCounterId: "b" };
test("switches to tail once, counts gaps and preserves ownership", async () => {
  const { ticketId } = await join("a");
  expect(ticketId).toBeTruthy();
  const other = await join("b", "b");
  const params = { ticketId };
  expect((await call("switch", move, params, "c")).status).toBe(404);
  for (let i = 0; i < 2; i++)
    expect((await call("switch", move, params, "a", "same")).status).toBe(200);
  expect(
    (
      await call(
        "switch",
        { ...move, targetCounterId: "c" },
        params,
        "a",
        "same",
      )
    ).status,
  ).toBe(409);
  expect(read("COUNTER#s#a").waitingCount).toBe(0);
  expect(read("COUNTER#s#b").waitingCount).toBe(2);
  expect((await call("mine")).ticket).toMatchObject({
    ticketId,
    displayNumber: "DEP-02-002",
    estimate: { peopleAhead: 1 },
  });
  expect(
    (
      await call(
        "cancel",
        { sourceCounterId: "b", version: 1 },
        { ticketId: other.ticketId },
        "b",
      )
    ).status,
  ).toBe(200);
  expect((await call("mine")).ticket.estimate.peopleAhead).toBe(0);
  expect((await join("c", "b")).ticketId).not.toBe(other.ticketId);
});
test("duplicate joins race, blocked and stale switches preserve the source", async () => {
  const results = await Promise.all([join("a"), join("b")]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const { ticket } = await call("mine");
  read("COUNTER#s#c").status = "PAUSED";
  for (const targetCounterId of ["c", ticket.counterId]) {
    expect(
      (
        await call(
          "switch",
          { ...move, sourceCounterId: ticket.counterId, targetCounterId },
          { ticketId: ticket.ticketId },
        )
      ).status,
    ).toBe(409);
  }
  expect(read("SERVICE#s").liveTickets).toBe(1);
  expect((await call("mine")).ticket).toMatchObject({
    counterId: ticket.counterId,
  });
});
test("two assignments contend on the same employee revision", async () => {
  seed("STAFF#free", { sub: "free", version: 1, status: "ACTIVE" });
  for (const cid of ["a", "b"]) read("COUNTER#s#" + cid).status = "PAUSED";
  const results = await Promise.all(
    ["a", "b"].map((counterId) =>
      call(
        "assign",
        { serviceId: "s", staffVersion: 1, staffSub: "free", version: 1 },
        { counterId },
      ),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
});
const next = (cid = "a", actor = cid) =>
  call("next", {}, { counterId: cid }, actor, undefined, "Staff");
const serve = (
  ticketId: string,
  action: string,
  version: number,
  request?: string,
) =>
  call(
    "serve",
    { version },
    { counterId: "a", ticketId, action },
    "a",
    request,
    "Staff",
  );
test("only assigned active Staff can claim and serve the FIFO head", async () => {
  const { ticketId } = await join("a");
  await join("b", "b");
  await join("a", "c");
  expect((await next("a", "b")).status).toBe(403);
  expect((await call("next", {}, { counterId: "a" })).status).toBe(403);
  const calls = await Promise.all([next(), next()]);
  expect(calls.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(read("COUNTER#s#a").currentTicketId).toBe(ticketId);
  expect(read("COUNTER#s#b").waitingCount).toBe(1);
  expect((await call("switch", move, { ticketId })).status).toBe(409);
  expect((await serve(ticketId, "complete", 2)).status).toBe(409);
  expect((await serve(ticketId, "no-show", 2)).status).toBe(409);
  expect((await serve(ticketId, "recall", 2)).status).toBe(200);
  expect((await serve(ticketId, "start", 3)).status).toBe(200);
  for (let i = 0; i < 2; i++)
    expect((await serve(ticketId, "complete", 4, "retry")).status).toBe(200);
  expect((await call("mine")).ticket.status).toBe("COMPLETED");
  expect((await join("b")).status).toBe(200);
  read("STAFF#a").status = "DISABLED";
  expect((await next()).status).toBe(403);
});
test("assigned staff see time in this line until first call, including after recall", async () => {
  const { ticketId } = await join("a");
  await next();
  const slot = read("VISIT#" + ticketId);
  slot.enteredCounterAt = new Date(
    Date.parse(slot.calledAt) - 125000,
  ).toISOString();
  await serve(ticketId, "recall", 2);
  const { snapshot } = await call("snapshot", {}, {}, "a", undefined, "Staff");
  expect(snapshot.waitedSeconds).toBe(125);
  expect(snapshot.current).not.toHaveProperty("enteredCounterAt");
});
test("no-show after grace releases slot and reservation", async () => {
  const { ticketId } = await join("a");
  await next();
  read("VISIT#" + ticketId).calledAt = "2020-01-01T00:00:00.000Z";
  expect((await serve(ticketId, "no-show", 2)).status).toBe(200);
  expect((await call("mine")).ticket.status).toBe("NO_SHOW");
  expect((await join("a")).status).toBe(200);
});
test("switch versus call leaves exactly one slot or one waiting row", async () => {
  const { ticketId } = await join("a");
  const result = await Promise.all([
    next(),
    call("switch", move, { ticketId }),
  ]);
  expect(result.map((r) => r.status).sort()).toEqual([200, 409]);
  const current = read("COUNTER#s#a").currentTicketId;
  const fifo = Array.from(rows.values()).filter(
    (row) => row.ticketNumber && row.ticketId === ticketId,
  );
  expect(Number(!!current) + fifo.length).toBe(1);
  expect(read("COUNTER#s#b").waitingCount).toBe(fifo.length);
});
test("simultaneous completions retain both samples once", async () => {
  const { record } = await import("./eta");
  const t = read("SERVICE#s");
  const sample = {
    ...t,
    serviceId: "s",
    status: "COMPLETED",
    calledAt: "2026-01-01T00:00:00Z",
    serviceStartedAt: "2026-01-01T00:00:30Z",
    completedAt: "2026-01-01T00:02:30Z",
  };
  await Promise.all(
    ["a", "b", "a"].map((counterId) =>
      record({ ...sample, counterId, ticketId: counterId }),
    ),
  );
  expect(read("DURATIONS#SERVICE#s").samples).toHaveLength(2);
  expect(read("DURATIONS#COUNTER#a").samples).toHaveLength(1);
});
test("staff can manage service and counters but cannot assign or change protected properties", async () => {
  const create = await call(
    "newService",
    { name: "Savings", status: "OPEN" },
    {},
    "a",
    "new",
    "Staff",
  );
  expect(create.status).toBe(200);
  const id = create.serviceId,
    publicId = read("SERVICE#" + id).publicServiceId;
  expect(
    (
      await call(
        "editService",
        { name: "Cards", version: 1 },
        { id },
        "a",
        undefined,
        "Staff",
      )
    ).status,
  ).toBe(200);
  expect(read("SERVICE#" + id).publicServiceId).toBe(publicId);
  const first = await call(
    "newCounter",
    { label: "Counter 1" },
    { id },
    "a",
    undefined,
    "Staff",
  );
  expect(first.status).toBe(200);
  expect(
    (await call("newCounter", { label: "counter 1" }, { id })).status,
  ).toBe(409);
  const params = { id, counterId: first.counterId };
  expect(
    (
      await call(
        "editCounter",
        { version: 1, assignedStaffSub: "a" },
        params,
        "a",
        undefined,
        "Staff",
      )
    ).status,
  ).toBe(400);
  expect(
    (await call("assign", { serviceId: id }, params, "a", undefined, "Staff"))
      .status,
  ).toBe(403);
  expect((await call("archiveCounter", { version: 1 }, params)).status).toBe(
    200,
  );
  expect((await call("archiveService", { version: 4 }, { id })).status).toBe(
    200,
  );
  expect((await call("mine", {}, { publicId })).status).toBe(404);
});
test("service-specific recovery expires only after termination", async () => {
  const { ticketId } = await join("a");
  const row = Array.from(rows.values()).find((r) =>
    r.recordKey?.startsWith("GUEST#"),
  )!;
  expect(row.v2ExpiresAt).toBeUndefined();
  expect(row.data.expires).toBeUndefined();
  expect(
    (await call("cancel", { version: 1, sourceCounterId: "a" }, { ticketId }))
      .status,
  ).toBe(200);
  rows.get(address(row))!.data.expires = 1;
  expect((await call("mine")).status).toBe(401);
  expect((await join("a")).status).toBe(401);
  expect((await join("a", "b")).status).toBe(200);
});
test("emergency handover preserves current ticket and denies previous employee", async () => {
  const { ticketId } = await join("a");
  await next();
  const c = read("COUNTER#s#a");
  c.status = "PAUSED";
  c.suspended = true;
  read("STAFF#a").status = "DISABLED";
  seed("STAFF#d", { version: 1, status: "ACTIVE", sub: "d" });
  expect(
    (
      await call(
        "assign",
        { serviceId: "s", staffSub: "d", staffVersion: 1, version: c.version },
        { counterId: "a" },
      )
    ).status,
  ).toBe(200);
  expect(read("COUNTER#s#a")).toMatchObject({
    currentTicketId: ticketId,
    assignedStaffSub: "d",
    status: "PAUSED",
  });
  expect((await serve(ticketId, "start", 2)).status).toBe(403);
  expect(
    (
      await call(
        "serve",
        { version: 2 },
        { counterId: "a", action: "start", ticketId },
        "d",
        undefined,
        "Staff",
      )
    ).status,
  ).toBe(200);
});
