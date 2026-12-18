// @vitest-environment jsdom
import { vi, expect, test, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getCurrentUser, fetchAuthSession } from "aws-amplify/auth";
import Shell from "./Shell";
vi.mock("aws-amplify/auth", () => ({
  getCurrentUser: vi.fn(),
  fetchAuthSession: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("@aws-amplify/ui-react", () => ({
  Authenticator: ({
    hideSignUp,
    formFields,
  }: {
    hideSignUp: boolean;
    formFields: { signIn: { username: { label: string } } };
  }) =>
    hideSignUp ? (
      <p>{formFields.signIn.username.label}</p>
    ) : (
      <p>Registration</p>
    ),
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function open(path: string, groups?: string[]) {
  history.replaceState(null, "", path);
  if (groups) {
    vi.mocked(getCurrentUser).mockResolvedValue({
      userId: "abc",
      username: "test",
    });
    vi.mocked(fetchAuthSession).mockResolvedValue({
      tokens: {
        idToken: { payload: { "cognito:groups": groups } },
        accessToken: { payload: {} },
      },
    });
  } else
    vi.mocked(getCurrentUser).mockRejectedValue({
      name: "UserUnAuthenticatedException",
    });
  render(
    <Shell
      guest={(id) => <p>Service {id}</p>}
      workspace={(role) => <p>{role} workspace</p>}
    />,
  );
}
test.each([
  ["/", "Employee sign-in"],
  ["/login", "Username (work email)"],
  ["/s/mobile", "Service mobile"],
])("guest direct visit to %s", async (path, expected) => {
  open(path);
  expect(await screen.findByText(expected)).toBeTruthy();
  expect(fetchAuthSession).not.toHaveBeenCalled();
  expect(screen.queryByRole("tab")).toBeNull();
});
test.each([
  ["Staff", "/staff/counter"],
  ["Admin", "/work/services"],
])("%s cannot join from a QR link", async (role, home) => {
  open("/s/deposits", [role]);
  expect(
    (await screen.findByText("Return to workspace")).getAttribute("href"),
  ).toBe(home);
  expect(screen.getByText("Sign out")).toBeTruthy();
  expect(screen.queryByText("Service deposits")).toBeNull();
});
test.each([
  ["Staff", "/admin/staff"],
  ["Staff", "/admin/services/abc/qr"],
  ["Staff", "/admin/assignments"],
  ["Admin", "/staff/counter"],
])("denies %s access to %s", async (role, path) => {
  open(path, [role]);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByRole("tab")).toBeNull();
});
test("legacy identities do not fall back to customer permissions", async () => {
  open("/work/counters", []);
  expect(await screen.findByText("Employee access required")).toBeTruthy();
});
