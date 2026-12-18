import { test, expect, vi } from "vitest";
import { authorize } from "./access";
import type { StaffProfile } from "../../../shared/v2";
const claims = (groups: string) => ({
  requestContext: {
    authorizer: { claims: { sub: "A", "cognito:groups": groups } },
  },
});
test.each([
  ["", "employee"],
  ["Admin,Staff", "employee"],
  ["Staff", "Admin"],
  ["Admin", "Staff"],
] as const)("denies %s for %s", async (g, r) => {
  const load = vi.fn();
  await expect(authorize(claims(g), r, load)).rejects.toMatchObject({
    status: 403,
  });
  expect(load).not.toHaveBeenCalled();
});
test("requires verified identity and rechecks active status for every request", async () => {
  const load = vi
    .fn()
    .mockResolvedValueOnce({ status: "ACTIVE", sub: "A" } as StaffProfile)
    .mockResolvedValue({ status: "DISABLED", sub: "A" });
  await expect(authorize({}, "employee", load)).rejects.toMatchObject({
    status: 401,
  });
  expect((await authorize(claims("Staff"), "employee", load)).role).toBe(
    "Staff",
  );
  await expect(
    authorize(claims("Staff"), "employee", load),
  ).rejects.toMatchObject({ status: 403 });
});
