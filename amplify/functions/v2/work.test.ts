import { test, expect, vi } from "vitest";
import { work } from "./work";
import type { Context } from "./http";
vi.mock("./store", async (original) => ({
  ...(await original<typeof import("./store")>()),
  service: async () => ({ version: 1, status: "OPEN", name: "A", children: 1 }),
  counter: async () => ({
    version: 1,
    status: "PAUSED",
    label: "B",
    waitingCount: 2,
    assignedStaffSub: "old",
  }),
  staff: async (sub: string) => ({
    sub,
    version: 1,
    status: "ACTIVE",
    assignedCounterId: sub === "old" ? "c" : undefined,
    assignedServiceId: "s",
  }),
  get: async () => undefined,
}));
const run = (action: string, body: object) =>
  work({
    actor: "admin",
    request: "k",
    hash: "h",
    ip: "test",
    action,
    body,
    params: { id: "s", counterId: "c" },
    query: {},
  } as Context);
test.each([
  ["editCounter", { version: 1, assignedStaffSub: "bad" }, 400],
  ["editCounter", { version: 1, status: "CLOSED" }, 409],
  ["archiveService", { version: 1 }, 409],
  ["editService", { version: 1, defaultServiceSeconds: 0, name: "x" }, 400],
  ["release", { version: 1, serviceId: "s" }, 409],
  [
    "assign",
    { serviceId: "s", staffVersion: 2, staffSub: "new", version: 1 },
    409,
  ],
] as const)(
  "protects %s",
  async (action, body, status) =>
    await expect(run(action, body)).rejects.toMatchObject({ status }),
);
test("handover conditions both staff profiles and preserves the line", async () => {
  const { writes } = await run("assign", {
    serviceId: "s",
    staffVersion: 1,
    staffSub: "new",
    version: 1,
  });
  expect(writes?.map((w) => w.Put?.Item?.recordKey)).toEqual([
    undefined,
    "STAFF#old",
    "STAFF#new",
    "COUNTER#s#c",
    expect.stringMatching(/^HANDOVER/),
  ]);
  expect(writes?.[3].Put?.Item?.data).toMatchObject({
    waitingCount: 2,
    assignedStaffSub: "new",
  });
});
