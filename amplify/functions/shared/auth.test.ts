import { expect, test } from "vitest";
import { requireStaff, requireUser } from "./auth";

function restEvent(claims: Record<string, unknown>) {
  return { requestContext: { authorizer: { claims } } };
}

const unauthenticated = { statusCode: 401, error: { code: "UNAUTHENTICATED" } };
const forbidden = { statusCode: 403, error: { code: "FORBIDDEN" } };

test("both guards reject missing or invalid verified identity", () => {
  for (const event of [
    {},
    { requestContext: { authorizer: null } },
    restEvent({ "cognito:groups": "Staff" }),
    restEvent({ sub: "  " }),
    restEvent({ sub: 42 }),
  ]) {
    expect(requireUser(event)).toMatchObject(unauthenticated);
    expect(requireStaff(event)).toMatchObject(unauthenticated);
  }
});

test("a signed-in user needs no group to use ordinary routes", () => {
  const event = restEvent({ sub: "customer-1" });
  expect(requireUser(event)).toEqual({ sub: "customer-1", groups: [] });
  expect(requireStaff(event)).toMatchObject(forbidden);
});

test("client identity and roles cannot replace authorizer claims", () => {
  const forged = {
    body: JSON.stringify({ sub: "other-user", role: "Staff", "cognito:groups": ["Staff"] }),
    headers: { Authorization: "Staff", "X-Role": "Staff" },
    queryStringParameters: { role: "Staff" },
  };
  const event = { ...forged, ...restEvent({ sub: "customer-1", role: "Staff" }) };
  expect(requireUser(event)).toEqual({ sub: "customer-1", groups: [] });
  expect(requireStaff(event)).toMatchObject(forbidden);
  expect(requireStaff({ ...forged, requestContext: {} })).toMatchObject(unauthenticated);
});

test.each([
  ["Staff", ["Staff"]],
  ["Customers,Staff", ["Customers", "Staff"]],
  ["[Customers, Staff]", ["Customers", "Staff"]],
  ['["Customers","Staff"]', ["Customers", "Staff"]],
] as const)("accepts verified REST group claim %s", (claim, groups) => {
  const event = restEvent({ sub: "member-1", "cognito:groups": claim });
  expect(requireStaff(event)).toEqual({ sub: "member-1", groups });
});

test("reads groups from a verified HTTP API JWT authorizer", () => {
  for (const claim of [["Customers", "Staff"], "[Customers Staff]"]) {
    const claims = { sub: "member-1", "cognito:groups": claim };
    const event = { requestContext: { authorizer: { jwt: { claims } } } };
    expect(requireStaff(event)).toEqual({ sub: "member-1", groups: ["Customers", "Staff"] });
  }
});

test("rejects partial matches, wrong case and malformed group lists", () => {
  for (const claim of [
    "NotStaff", "staff", "StaffAdmin", "Staff,", "[Staff", '["Staff",]',
    ["Staff", null], ["Customers,Staff"], { Staff: true },
  ]) {
    const event = restEvent({ sub: "customer-1", "cognito:groups": claim });
    expect(requireStaff(event)).toMatchObject(forbidden);
  }
});

test("rejects conflicting authorizers instead of mixing identities", () => {
  const authorizer = {
    claims: { sub: "customer-1" },
    jwt: { claims: { sub: "member-1", "cognito:groups": ["Staff"] } },
  };
  expect(requireStaff({ requestContext: { authorizer } })).toMatchObject(unauthenticated);
});
