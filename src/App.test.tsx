// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { fetchAuthSession } from "aws-amplify/auth";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./LegacyApp";
import type { ListQueuesResponse } from "../shared/queue";
import { getMyTicket, getQueues } from "./services/queueService";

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

vi.mock("./services/apiConfig", () => ({
  getApiBaseUrl: () => "https://example.test/dev",
}));
vi.mock("./services/queueService", async (original) => ({
  ...(await original<typeof import("./services/queueService")>()),
  getQueues: vi.fn(),
  getMyTicket: vi.fn(async () => ({ ticket: null })),
  joinQueue: vi.fn(),
}));

const session = vi.mocked(fetchAuthSession);
const loadQueues = vi.mocked(getQueues);
const queueList: ListQueuesResponse = {
  queues: [
    { id: "q1", name: "Reception", status: "OPEN" },
    { id: "q2", name: "Collections", status: "PAUSED" },
  ],
};

function withGroups(groups: string[] | string) {
  return {
    tokens: {
      accessToken: { payload: {} },
      idToken: { payload: { "cognito:groups": groups } },
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  session.mockReset().mockResolvedValue({});
  loadQueues.mockReset().mockResolvedValue(queueList);
});

afterEach(cleanup);

test("loads queue cards and allows one selection, including paused queues", async () => {
  render(<App />);
  expect(screen.getByRole("status").textContent).toMatch(/loading queues/i);
  const [open, paused] = await screen.findAllByRole("listitem");
  expect(within(open).getByRole("heading", { name: "Reception" })).toBeTruthy();
  expect(within(open).getByText("Open")).toBeTruthy();
  expect(
    within(paused).getByRole("heading", { name: "Collections" }),
  ).toBeTruthy();
  expect(within(paused).getByText("Paused")).toBeTruthy();
  expect(within(paused).getByText(/existing tickets only/i)).toBeTruthy();

  const first = screen.getByRole("button", {
    name: /select queue: reception/i,
  });
  const second = screen.getByRole("button", {
    name: /select queue: collections/i,
  });
  fireEvent.click(first);
  expect(first.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(second);
  await screen.findByText(/This queue is paused/i);
  expect(first.getAttribute("aria-pressed")).toBe("false");
  expect(second.getAttribute("aria-pressed")).toBe("true");
  expect(localStorage.getItem("queueflow:selectedQueue:user-1")).toBe("q2");
  expect(loadQueues).toHaveBeenCalledTimes(1);
});

test("keeps the same queue selected when a refresh changes its name and status", async () => {
  render(<App />);
  fireEvent.click(
    await screen.findByRole("button", { name: /select queue: reception/i }),
  );
  loadQueues.mockResolvedValueOnce({
    queues: [
      queueList.queues[1],
      { id: "q1", name: "Front desk", status: "PAUSED" },
    ],
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(
    await screen.findByRole("button", { name: /front desk/i, pressed: true }),
  ).toBeTruthy();
  await screen.findByText(/This queue is paused/i);
  expect(screen.getAllByText("Paused")).toHaveLength(2);
});

test("refreshes an empty list without displaying placeholder queues", async () => {
  loadQueues.mockResolvedValueOnce({ queues: [] });
  render(<App />);
  expect(await screen.findByText(/no queues are available/i)).toBeTruthy();
  expect(screen.queryByRole("listitem")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(
    await screen.findByRole("heading", { name: "Reception" }),
  ).toBeTruthy();
});

test("recovers from a failed queue request when the customer retries", async () => {
  loadQueues.mockRejectedValueOnce(new Error("Offline"));
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /load the queues/i,
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("status").textContent).toMatch(/loading queues/i);
  expect(
    await screen.findByRole("heading", { name: "Reception" }),
  ).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(loadQueues).toHaveBeenCalledTimes(2);
});

test("signing out cancels an outstanding queue request", () => {
  loadQueues.mockReturnValueOnce(new Promise(() => {}));
  render(<App />);
  const [signal] = loadQueues.mock.calls[0];
  expect(signal?.aborted).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
  expect(signal?.aborted).toBe(true);
});

test("signing out aborts the live ticket request and stops future polls", async () => {
  vi.useFakeTimers();
  try {
    localStorage.setItem("queueflow:selectedQueue:user-1", "q1");
    const lookup = vi.mocked(getMyTicket).mockClear();
    lookup.mockResolvedValueOnce({
      ticket: {
        queueId: "q1",
        ticketId: "t1",
        number: 1,
        status: "CALLED",
        ahead: null,
      },
    });
    lookup.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      render(<App />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    const signal = lookup.mock.calls[1][1];
    expect(signal?.aborted).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(signal?.aborted).toBe(true);
    fireEvent(window, new Event("online"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(lookup).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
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

  expect(screen.getByRole("heading", { name: "Service queues" })).toBeTruthy();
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
