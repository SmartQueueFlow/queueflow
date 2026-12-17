import { GetCommand, QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Ticket } from "../../shared/queue";
import {
  activeKey,
  latestKey,
  queueKey,
  ticketKey,
  waitingKey,
  type TicketRecord,
} from "../storage/keys";
import { handler as customer } from "./customer/handler";
import { handler as staff } from "./staff/handler";

const mock = vi.hoisted(() => ({ send: vi.fn(), sequence: 0 }));
vi.mock("node:crypto", async (original) => ({
  ...(await original<typeof import("node:crypto")>()),
  randomUUID: () => `ticket-${++mock.sequence}`,
}));
vi.mock("@aws-sdk/lib-dynamodb", async (original) => ({
  ...(await original<typeof import("@aws-sdk/lib-dynamodb")>()),
  DynamoDBDocumentClient: { from: () => ({ send: mock.send }) },
}));

type Row = Record<string, unknown>;
type Rows = Map<string, Row>;
type Write = NonNullable<TransactWriteCommand["input"]["TransactItems"]>[number];
const key = (table: string, row: Row) =>
  JSON.stringify([table, row.queueId, row.recordKey ?? row.ticketNumber]);

// Evaluate only the expressions emitted by the four handlers. Never infer a
// missing condition from the intended operation, or silently accept a new one.
function apply(rows: Rows, { Put, Update, Delete }: Write) {
  const op = Put ?? Update ?? Delete!;
  const id = key(op.TableName!, Put?.Item ?? Update?.Key ?? Delete!.Key!);
  const row = rows.get(id);
  const names = op.ExpressionAttributeNames ?? {};
  const values = op.ExpressionAttributeValues ?? {};
  for (const term of op.ConditionExpression?.split(" AND ") ?? []) {
    const exists = /^attribute_(not_)?exists\((\w+)\)$/.exec(term);
    if (exists) {
      const [, negated, field] = exists;
      const present = !!row && Object.hasOwn(row, field);
      if (negated ? present : !present) return false;
    } else {
      const match = /^(#?\w+) = (:\w+)$/.exec(term);
      if (!match) throw new Error(`Unsupported condition: ${term}`);
      const [, field, value] = match;
      if (!row || row[names[field] ?? field] !== values[value]) return false;
    }
  }

  if (Put) rows.set(id, structuredClone(Put.Item!));
  if (Delete) rows.delete(id);
  if (Update) {
    const next = { ...row };
    switch (Update.UpdateExpression) {
      case "SET lastNumber = :next, #version = :nextVersion":
        next.lastNumber = values[":next"];
        next.version = values[":nextVersion"];
        break;
      case "SET currentTicketId = :id ADD #version :one":
        next.currentTicketId = values[":id"];
        next.version = Number(next.version) + values[":one"];
        break;
      case "REMOVE currentTicketId ADD #version :one":
        delete next.currentTicketId;
        next.version = Number(next.version) + values[":one"];
        break;
      case "SET #status = :called":
      case "SET #status = :cancelled":
      case "SET #status = :completed":
        next.status = values[Update.UpdateExpression.split(" = ")[1]];
        break;
      default:
        throw new Error(`Unsupported update: ${Update.UpdateExpression}`);
    }
    rows.set(id, next);
  }
  return true;
}

function store() {
  let rows: Rows = new Map();
  for (const queueId of ["q1", "q2"]) {
    rows.set(key("queues", queueKey(queueId)), {
      queueId,
      status: "OPEN",
      lastNumber: 0,
      version: 0,
    });
  }
  const commits: Rows[] = [];
  const beforeCommit = vi.fn();
  let conflicts = 0;

  mock.send.mockImplementation(
    async (command: GetCommand | QueryCommand | TransactWriteCommand) => {
      if (command instanceof GetCommand) {
        const { TableName, Key } = command.input;
        return { Item: structuredClone(rows.get(key(TableName!, Key!))) };
      }
      if (command instanceof QueryCommand) {
        const { TableName, ExpressionAttributeValues: values, Limit, Select } = command.input;
        if (TableName !== "waiting") throw new Error("Unexpected query");
        const before = values![":number"] ?? Infinity;
        const items = [...rows.values()]
          .filter(
            (r) =>
              r.queueId === values![":queueId"] &&
              typeof r.ticketNumber === "number" &&
              r.ticketNumber < before,
          )
          .sort((a, b) => Number(a.ticketNumber) - Number(b.ticketNumber))
          .slice(0, Limit);
        return Select === "COUNT" ? { Count: items.length } : { Items: structuredClone(items) };
      }

      await beforeCommit();
      // Stage all changes against the state at commit time. Earlier snapshots
      // remain immutable, including when a later condition rejects the write.
      const pending = new Map(rows);
      for (const item of command.input.TransactItems!) {
        if (!apply(pending, item)) {
          conflicts++;
          throw Object.assign(new Error("Conditional write failed"), {
            name: "TransactionCanceledException",
            CancellationReasons: [{ Code: "ConditionalCheckFailed" }],
          });
        }
      }
      rows = pending;
      commits.push(rows);
      return {};
    },
  );
  return {
    commits,
    beforeCommit,
    get conflicts() {
      return conflicts;
    },
    get: (table: string, row: Row) => rows.get(key(table, row)),
  };
}

function checkInvariants(rows: Rows) {
  for (const queueId of ["q1", "q2"]) {
    const partition = [...rows.values()].filter((row) => row.queueId === queueId);
    const tickets = partition.filter((r) =>
      String(r.recordKey).startsWith("TICKET#"),
    ) as TicketRecord[];
    const active = tickets.filter((t) => t.status === "WAITING" || t.status === "CALLED");
    const called = active.filter((t) => t.status === "CALLED");
    expect(new Set(active.map((t) => t.ownerSub)).size).toBe(active.length);
    expect(called.length).toBeLessThanOrEqual(1);
    expect(rows.get(key("queues", queueKey(queueId)))?.currentTicketId).toBe(called[0]?.ticketId);
    expect(partition.filter((r) => String(r.recordKey).startsWith("ACTIVE#"))).toHaveLength(
      active.length,
    );
    expect(partition.filter((r) => "ticketNumber" in r)).toHaveLength(
      active.length - called.length,
    );
    for (const { ownerSub, ticketId, number, status } of active) {
      expect(rows.get(key("tickets", activeKey(queueId, ownerSub)))?.ticketId).toBe(ticketId);
      expect(rows.get(key("tickets", latestKey(queueId, ownerSub)))?.ticketId).toBe(ticketId);
      const fifo = rows.get(key("waiting", waitingKey(queueId, number)));
      expect(fifo?.ticketId).toBe(status === "WAITING" ? ticketId : undefined);
    }
  }
}

let db: ReturnType<typeof store>;
beforeEach(() => {
  vi.stubEnv("QUEUE_TABLE", "queues");
  vi.stubEnv("TICKET_TABLE", "tickets");
  vi.stubEnv("WAITING_TABLE", "waiting");
  mock.sequence = 0;
  mock.send.mockReset();
  db = store();
});

afterEach(() => {
  vi.unstubAllEnvs();
  // Assert outside the Lambda error boundary so a failed assertion cannot become an HTTP 500.
  db.commits.forEach(checkInvariants);
});

function event(sub: string, route: string, id = "q1", ticketId?: string) {
  const claims = { sub, "cognito:groups": sub.startsWith("operator") ? "Staff" : "Customer" };
  return {
    httpMethod: route === "service" || route === "tickets/me" ? "GET" : "POST",
    resource: `/queues/{id}/${route}`,
    pathParameters: { id, ticketId },
    requestContext: { authorizer: { claims } },
  };
}

const join = (sub = "alice", id?: string) => customer(event(sub, "tickets", id));
const next = (sub = "operator1", id?: string) => staff(event(sub, "next", id));
const cancel = (ticketId: string) =>
  customer(event("alice", "tickets/{ticketId}/cancel", "q1", ticketId));
const complete = (ticketId: string, sub = "operator1") =>
  staff(event(sub, "tickets/{ticketId}/complete", "q1", ticketId));

type Response = Awaited<ReturnType<typeof staff>>;
function ticket(result: Response): Ticket {
  expect(result.statusCode).toBe(200);
  return JSON.parse(result.body).ticket;
}

async function service(current: Ticket | null, waitingCount: number, id = "q1") {
  const result = await staff(event("operator1", "service", id));
  expect(result.statusCode).toBe(200);
  expect(JSON.parse(result.body)).toEqual({ current, waitingCount });
}

// Hold the first transaction after its reads while the rival handler commits.
// This forces both to observe the same initial state without sleeps or timers.
async function race(first: () => Promise<Response>, rival: () => Promise<Response>) {
  const previous = db.conflicts;
  let winner!: Response;
  db.beforeCommit.mockImplementationOnce(async () => {
    winner = await rival();
  });
  const delayed = await first();
  expect(db.conflicts).toBe(previous + 1);
  return { delayed, winner: ticket(winner) };
}

test("concurrent joins by one customer share a ticket and consume one number", async () => {
  const { delayed, winner } = await race(join, join);
  expect(ticket(delayed)).toEqual(winner);
  expect(winner).toMatchObject({ number: 1, status: "WAITING" });
  expect(db.commits).toHaveLength(1);
  expect(db.get("queues", queueKey("q1"))?.lastNumber).toBe(1);
  await service(null, 1);
});

test("two customers join concurrently and a double call claims only the FIFO head", async () => {
  const { delayed, winner } = await race(join, () => join("bob"));
  expect(winner.number).toBe(1);
  expect(ticket(delayed)).toMatchObject({ number: 2, status: "WAITING" });
  await service(null, 2);
  const calls = await race(next, () => next("operator2"));
  expect(calls.delayed.statusCode).toBe(409);
  expect(calls.winner).toEqual({ ...winner, status: "CALLED" });
  await service(calls.winner, 1);
  expect(ticket(await join("bob"))).toEqual(calls.winner);
  expect(ticket(await join())).toEqual(ticket(delayed));
});

test.each(["cancel", "call"])("%s wins a race for the same waiting ticket", async (winner) => {
  const waiting = ticket(await join());
  const withdraw = () => cancel(waiting.ticketId);
  const result = winner === "call" ? await race(withdraw, next) : await race(next, withdraw);
  expect(result.delayed.statusCode).toBe(409);
  expect(result.winner).toEqual({ ...waiting, status: winner === "call" ? "CALLED" : "CANCELLED" });
  expect(ticket(await customer(event("alice", "tickets/me")))).toEqual(result.winner);
  await service(winner === "call" ? result.winner : null, 0);
  expect(db.get("tickets", latestKey("q1", "alice"))?.ticketId).toBe(waiting.ticketId);
  expect(db.commits).toHaveLength(2);
});

test("a call retries the FIFO lookup when cancellation wins and another customer is waiting", async () => {
  const first = ticket(await join());
  const second = ticket(await join("bob"));
  expect(ticket(await customer(event("bob", "tickets/me"))).ahead).toBe(1);
  const { delayed, winner } = await race(next, () => cancel(first.ticketId));
  expect(winner.status).toBe("CANCELLED");
  expect(ticket(delayed)).toEqual({ ...second, status: "CALLED" });
  await service(ticket(delayed), 0);
});

test("a delayed completion cannot clear a rejoined customer's new slot or another queue", async () => {
  ticket(await join("alice", "q2"));
  const other = ticket(await next("operator2", "q2"));
  ticket(await join());
  const old = ticket(await next());
  let replacement!: Ticket;
  db.beforeCommit.mockImplementationOnce(async () => {
    ticket(await complete(old.ticketId, "operator2"));
    ticket(await join());
    replacement = ticket(await next("operator2"));
  });
  expect((await complete(old.ticketId)).statusCode).toBe(409);
  expect(db.conflicts).toBe(1);
  expect(replacement.number).toBe(2);
  expect(replacement.ticketId).not.toBe(old.ticketId);
  expect(db.get("tickets", ticketKey("q1", old.ticketId))?.status).toBe("COMPLETED");
  expect(ticket(await join())).toEqual(replacement);
  await service(replacement, 0);
  await service(other, 0, "q2");
});
