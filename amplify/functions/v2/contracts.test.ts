import { expect, test } from "vitest";
import {
  employeeRole,
  live,
  transitions,
  type State,
} from "../../../shared/v2";

test.each([
  [[], undefined],
  [["Customer"], undefined],
  [["Admin", "Staff"], undefined],
  [["Staff"], "Staff"],
  [["Admin"], "Admin"],
  ["Staff", undefined],
] as const)("roles %j", (groups, role) =>
  expect(employeeRole(groups)).toBe(role),
);

test.each([
  ["WAITING", ["CALLED", "CANCELLED"]],
  ["CALLED", ["IN_SERVICE", "NO_SHOW"]],
  ["IN_SERVICE", ["COMPLETED"]],
  ["NO_SHOW", []],
  ["COMPLETED", []],
  ["CANCELLED", []],
] as [State, State[]][])("%s transitions", (state, next) => {
  expect(transitions[state]).toEqual(next);
  expect(live(state)).toBe(Boolean(next.length));
});
