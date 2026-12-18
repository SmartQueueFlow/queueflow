// @vitest-environment jsdom
import { vi, expect, test, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  ["/login", "Username (work email)"],
  ["/s/mobile", "Service mobile"],
])("guest direct visit to %s", async (path, expected) => {
  open(path);
  expect(await screen.findByText(expected)).toBeTruthy();
  expect(fetchAuthSession).not.toHaveBeenCalled();
  expect(screen.queryByRole("tab")).toBeNull();
});
test("the public home links to employee login and shows only read-only product tabs", async () => {
  open("/");
  expect(
    (await screen.findAllByRole("link", { name: "Employee Login" })).every(
      (a) => a.getAttribute("href") === "/login",
    ),
  ).toBe(true);
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
    "Administrator",
    "Staff",
    "Customer",
  ]);
  expect(fetchAuthSession).not.toHaveBeenCalled();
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
  ["Staff", "/admin/overview"],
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
test.each([
  ["Admin", "/work/services"],
  ["Staff", "/staff/counter"],
])("the home page links %s to their workspace", async (role, path) => {
  open("/", [role]);
  const links = await screen.findAllByRole("link", { name: "Dashboard" });
  expect(links.every((link) => link.getAttribute("href") === path)).toBe(true);
});
test("the homepage remains public if session lookup fails, including keyboard-operated previews", async () => {
  open("/");
  vi.mocked(getCurrentUser).mockRejectedValue(new Error("offline"));
  fireEvent(window, new Event("pageshow"));
  const tab = screen.getByRole("tab", { name: "Administrator" });
  fireEvent.keyDown(tab, { key: "ArrowRight" });
  const staff = screen.getByRole("tab", { name: "Staff" });
  expect(document.activeElement).toBe(staff);
  expect(staff.getAttribute("aria-selected")).toBe("true");
  expect(
    screen.getByRole("tabpanel").querySelector("img")?.getAttribute("src"),
  ).toBe("/Staff.webp");
  expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
});
