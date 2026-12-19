import { test, expect, vi } from "vitest";
import { overview, resolve } from "./public";
import type { Service } from "../../../shared/v2";
vi.mock("./store", () => ({
  get: async () => undefined,
  counterKey: vi.fn(),
  page: async () => ({
    items: [
      {
        label: "A",
        assignedStaffSub: "secret",
        currentTicketId: "private",
        status: "PAUSED",
      },
      { label: "B", status: "ARCHIVED" },
      { label: "C", status: "OPEN" },
    ],
  }),
  required: async () => ({ serviceId: "s" }),
  service: async () => ({ publicServiceId: "x", status: "ARCHIVED" }),
}));
test("projects public counters, explains unavailable lines and hides archives", async () => {
  const data = await overview({ status: "OPEN" } as Service);
  expect(data.counters.map((c) => c.unavailable)).toEqual([
    "Counter paused",
    "No active employee",
  ]);
  expect(JSON.stringify(data)).not.toMatch(/secret|private/);
  await expect(resolve("x")).rejects.toMatchObject({ status: 404 });
});
