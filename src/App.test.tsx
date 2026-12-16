// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { fetchAuthSession } from "aws-amplify/auth";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";

vi.mock("aws-amplify/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("aws-amplify/auth")>()),
  fetchAuthSession: vi.fn(),
}));

vi.mock("@aws-amplify/ui-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-amplify/ui-react")>()),
  Authenticator({ children }: { children: (session: object) => ReactNode }) {
    const [signedIn, setSignedIn] = useState(true);
    if (!signedIn) {
      return <button onClick={() => setSignedIn(true)}>Sign In</button>;
    }
    return children({
      user: {
        userId: "user-1",
        signInDetails: { loginId: "test@example.com" },
      },
      signOut: () => setSignedIn(false),
    });
  },
}));

vi.mock("./services/queueService", () => ({
  getQueues: async () => ({
    queues: [{ id: "q1", name: "Reception", status: "OPEN" }],
  }),
}));

const session = vi.mocked(fetchAuthSession);

function withGroups(groups: string[] | string) {
  return {
    tokens: {
      accessToken: { payload: {} },
      idToken: { payload: { "cognito:groups": groups } },
    },
  };
}

beforeEach(() => {
  session.mockReset().mockResolvedValue({});
});

afterEach(cleanup);

test("shows the queue response when the user tests the connection", async () => {
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "Test AWS Connection" }));

  const response = await screen.findByText(/Reception/);
  expect(response.textContent).toContain("OPEN");
});

test.each([
  ["missing groups", {}],
  ["other groups", withGroups(["Customer", "staff", "StaffAdmin"])],
  ["malformed groups", withGroups("Staff")],
] as const)("hides staff navigation for %s", async (_, authSession) => {
  session.mockResolvedValue(authSession);
  await act(async () => {
    render(<App />);
  });

  expect(screen.getByRole("tabpanel", { name: "Customer" })).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Staff" })).toBeNull();
  expect(screen.queryByText("Staff home")).toBeNull();
});

test("keeps the customer view if session lookup fails", async () => {
  session.mockRejectedValue(new Error("Session unavailable"));
  await act(async () => {
    render(<App />);
  });

  expect(screen.getByRole("heading", { name: "Customer home" })).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Staff" })).toBeNull();
});

test("staff start on Customer and can switch views by keyboard", async () => {
  session.mockResolvedValue(withGroups(["Customer", "Staff"]));
  render(<App />);

  const staff = await screen.findByRole("tab", { name: "Staff" });
  const customer = screen.getByRole("tab", {
    name: "Customer",
    selected: true,
  });
  customer.focus();
  fireEvent.keyDown(customer, { key: "ArrowRight" });
  expect(document.activeElement).toBe(staff);
  expect(screen.getByRole("tabpanel", { name: "Staff" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Staff home" })).toBeTruthy();

  fireEvent.keyDown(staff, { key: "ArrowLeft" });
  expect(screen.getByRole("tabpanel", { name: "Customer" })).toBeTruthy();
});

test("signing out clears the selected staff view and reloads permissions", async () => {
  session.mockResolvedValueOnce(withGroups(["Staff"]));
  render(<App />);

  fireEvent.click(await screen.findByRole("tab", { name: "Staff" }));
  expect(screen.getByRole("tabpanel", { name: "Staff" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
  expect(screen.queryByRole("tablist")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
  expect(
    await screen.findByRole("tab", { name: "Customer", selected: true }),
  ).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Staff" })).toBeNull();
  expect(session).toHaveBeenCalledTimes(2);
});

test("a late staff session cannot enable Staff after another sign-in", async () => {
  let finishLookup!: () => void;
  session.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishLookup = () => resolve(withGroups(["Staff"]));
      }),
  );
  render(<App />);
  expect(screen.queryByRole("tab", { name: "Staff" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
  fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
  await act(async () => finishLookup());

  expect(screen.getByRole("tabpanel", { name: "Customer" })).toBeTruthy();
  expect(screen.queryByRole("tab", { name: "Staff" })).toBeNull();
});
