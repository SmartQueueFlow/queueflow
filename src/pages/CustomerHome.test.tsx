// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { fetchAuthSession } from "aws-amplify/auth";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Queue, Ticket } from "../../shared/queue";
import CustomerHome from "./CustomerHome";

vi.mock("../services/apiConfig", () => ({
  getApiBaseUrl: () => "https://example.test/dev",
}));
vi.mock("aws-amplify/auth", async (original) => ({
  ...(await original<typeof import("aws-amplify/auth")>()),
  fetchAuthSession: vi.fn(),
}));

const request = vi.fn<typeof fetch>();
const session = vi.mocked(fetchAuthSession);
const open: Queue = { id: "q 1", name: "Reception", status: "OPEN" };
const paused: Queue = { id: "q2", name: "Collections", status: "PAUSED" };
const ticket = {
  queueId: open.id,
  ticketId: "t42",
  number: 42,
  status: "WAITING",
  ahead: 0,
} satisfies Ticket;

function respond(body: unknown, status = 200) {
  request.mockResolvedValueOnce(Response.json(body, { status }));
}

function joinButton() {
  return screen.getByRole<HTMLButtonElement>("button", { name: "Join queue" });
}

async function select(name = open.name) {
  fireEvent.click(
    await screen.findByRole("button", { name: `Select queue: ${name}` }),
  );
}

beforeEach(() => {
  localStorage.clear();
  session.mockReset().mockResolvedValue({
    tokens: {
      accessToken: { payload: {} },
      idToken: { payload: {}, toString: () => "mock-id" },
    },
  });
  vi.stubGlobal("fetch", request.mockReset());
  respond({ queues: [open, paused] });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

test("checks the ticket before joining, blocks double clicks and renders the server ticket", async () => {
  let finishCheck!: (response: Response) => void;
  let finishJoin!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finishCheck = resolve;
    }),
  );
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finishJoin = resolve;
    }),
  );
  render(<CustomerHome userId="alice" />);
  await select();
  expect(joinButton().disabled).toBe(true);
  fireEvent.click(joinButton());
  await act(async () => finishCheck(Response.json({ ticket: null })));
  expect(joinButton().disabled).toBe(false);
  const button = joinButton();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(button.disabled).toBe(true);
  await act(async () => finishJoin(Response.json({ ticket })));
  expect(
    screen.getByRole("article", { name: open.name }).textContent,
  ).toContain("Ticket 42");
  expect(screen.queryByRole("button", { name: "Join queue" })).toBeNull();
  expect(
    request.mock.calls.map(([url, options]) => [options?.method, url]),
  ).toEqual([
    ["GET", "https://example.test/dev/queues"],
    ["GET", "https://example.test/dev/queues/q%201/tickets/me"],
    ["POST", "https://example.test/dev/queues/q%201/tickets"],
  ]);
  expect(request.mock.calls[2][1]?.body).toBeUndefined();
});

test("reload restores only this user's queue and fetches the current ticket again", async () => {
  respond({ ticket });
  const first = render(<CustomerHome userId="alice" />);
  await select();
  expect(await screen.findByText("Waiting")).toBeTruthy();
  first.unmount();

  respond({ queues: [open, paused] });
  const other = render(<CustomerHome userId="bob" />);
  await screen.findByRole("list");
  expect(screen.queryByRole("button", { pressed: true })).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
  other.unmount();

  respond({ queues: [{ ...open, status: "PAUSED" }] });
  respond({ ticket: { ...ticket, status: "CALLED", ahead: null } });
  render(<CustomerHome userId="alice" />);
  expect(await screen.findByText("Called")).toBeTruthy();
  expect(screen.getByRole("button", { pressed: true })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Join queue" })).toBeNull();
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(
    Array(5).fill("GET"),
  );
});

test("does not enable joining a paused queue even when there is no ticket", async () => {
  respond({ ticket: null });
  render(<CustomerHome userId="alice" />);
  await select(paused.name);
  await screen.findByText(/queue is paused/i);
  expect(joinButton().disabled).toBe(true);
  fireEvent.click(joinButton());
  expect(request).toHaveBeenCalledTimes(2);
});

test("an expired ticket lookup cannot be mistaken for an empty ticket", async () => {
  respond({ message: "Unauthorized" }, 401);
  render(<CustomerHome userId="alice" />);
  await select();
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /sign in again/i,
  );
  expect(joinButton().disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

test("an expired session during join blocks submission and explains how to sign in again", async () => {
  respond({ ticket: null });
  render(<CustomerHome userId="alice" />);
  await select();
  await screen.findByText(/don’t have a ticket/i);
  session.mockResolvedValueOnce({});
  fireEvent.click(joinButton());
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /session has expired/i,
  );
  expect(joinButton().disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
});

test("a pause during join refreshes availability and ticket status without repeating the POST", async () => {
  respond({ ticket: null });
  respond({ code: "CONFLICT", message: "This queue is paused." }, 409);
  respond({ queues: [{ ...open, status: "PAUSED" }] });
  respond({ ticket: null });
  render(<CustomerHome userId="alice" />);
  await select();
  await screen.findByText(/don’t have a ticket/i);
  fireEvent.click(joinButton());
  await screen.findByText(/queue is paused/i);
  expect(screen.getByText("Paused")).toBeTruthy();
  expect(joinButton().disabled).toBe(true);
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual([
    "GET",
    "GET",
    "POST",
    "GET",
    "GET",
  ]);
});

test("a late ticket lookup cannot replace a different selection", async () => {
  let finish!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  respond({ ticket: null });
  render(<CustomerHome userId="alice" />);
  await select();
  await select(paused.name);
  await screen.findByText(/queue is paused/i);
  expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => finish(Response.json({ ticket })));
  expect(screen.queryByRole("article")).toBeNull();
  expect(joinButton().disabled).toBe(true);
});

test("refresh recovers a ticket after a lost join response without another POST", async () => {
  respond({ ticket: null });
  request.mockRejectedValueOnce(new TypeError("Connection lost"));
  respond({ queues: [open] });
  respond({ ticket });
  render(<CustomerHome userId="alice" />);
  await select();
  await screen.findByText(/don’t have a ticket/i);
  fireEvent.click(joinButton());
  await screen.findByRole("alert");
  expect(joinButton().disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(await screen.findByText("Waiting")).toBeTruthy();
  expect(
    request.mock.calls.filter(([, options]) => options?.method === "POST"),
  ).toHaveLength(1);
});

test("a ticket from a different queue never enables joining or displays that ticket", async () => {
  respond({ ticket: { ...ticket, queueId: "other" } });
  render(<CustomerHome userId="alice" />);
  await select();
  await screen.findByRole("alert");
  expect(screen.queryByRole("article")).toBeNull();
  expect(joinButton().disabled).toBe(true);
});

async function openConfirmation() {
  render(<CustomerHome userId="alice" />);
  await select();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel ticket" }));
  return screen.getByRole("button", { name: "Confirm cancellation" });
}

test("Escape and Keep ticket dismiss confirmation and restore focus without cancelling", async () => {
  respond({ ticket });
  await openConfirmation();
  expect(screen.getByRole("group", { name: "Cancel ticket 42?" })).toBeTruthy();
  const keep = screen.getByRole("button", { name: "Keep ticket" });
  expect(document.activeElement).toBe(keep);
  fireEvent.keyDown(keep, { key: "Escape" });
  const cancel = screen.getByRole("button", { name: "Cancel ticket" });
  expect(document.activeElement).toBe(cancel);

  fireEvent.click(cancel);
  fireEvent.click(screen.getByRole("button", { name: "Keep ticket" }));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Cancel ticket" }),
  );
  expect(screen.getByText("Waiting")).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
});

test("confirmation cancels once by ID and rejoining gets a new ticket", async () => {
  const waiting = { ...ticket, ticketId: "t 42" };
  respond({ ticket: waiting });
  let finish!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const confirm = await openConfirmation();
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(screen.getByText("Cancelling ticket…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /cancel|rejoin/i })).toBeNull();
  await act(async () =>
    finish(
      Response.json({
        ticket: { ...waiting, status: "CANCELLED", ahead: null },
      }),
    ),
  );
  expect(screen.getByText("Cancelled")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel ticket" })).toBeNull();
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2][0]).toBe(
    "https://example.test/dev/queues/q%201/tickets/t%2042/cancel",
  );
  expect(request.mock.calls[2][1]?.method).toBe("POST");
  expect(request.mock.calls[2][1]?.body).toBeUndefined();

  respond({ ticket: { ...ticket, ticketId: "t43", number: 43 } });
  fireEvent.click(screen.getByRole("button", { name: "Rejoin queue" }));
  await screen.findByText("Waiting");
  expect(screen.getByRole("article").textContent).toContain("Ticket 43");
  expect(screen.getByRole("button", { name: "Cancel ticket" })).toBeTruthy();
  expect(request.mock.calls[3][0]).toBe(
    "https://example.test/dev/queues/q%201/tickets",
  );
  expect(request.mock.calls[3][1]?.method).toBe("POST");
});

test("a 409 refreshes the ticket and shows Called when staff won the race", async () => {
  respond({ ticket });
  respond({ code: "CONFLICT", message: "Ticket is no longer waiting." }, 409);
  respond({ ticket: { ...ticket, status: "CALLED", ahead: null } });
  fireEvent.click(await openConfirmation());
  await screen.findByText("Called");
  expect(screen.getByText("Please go to the counter now.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /cancel|join/i })).toBeNull();
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual([
    "GET",
    "GET",
    "POST",
    "GET",
  ]);
  expect(request.mock.calls[3][0]).toBe(
    "https://example.test/dev/queues/q%201/tickets/me",
  );
});

test("a response for another ticket cannot falsely confirm cancellation or enable rejoining", async () => {
  respond({ ticket });
  respond({
    ticket: { ...ticket, ticketId: "other", status: "CANCELLED", ahead: null },
  });
  fireEvent.click(await openConfirmation());
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /confirm cancellation/i,
  );
  expect(screen.queryByText("Cancelled")).toBeNull();
  expect(screen.queryByRole("button", { name: "Rejoin queue" })).toBeNull();
});

test("a completed ticket allows rejoining an open queue", async () => {
  respond({ ticket: { ...ticket, status: "COMPLETED", ahead: null } });
  render(<CustomerHome userId="alice" />);
  await select();
  await screen.findByText("Completed");
  expect(screen.queryByRole("button", { name: "Cancel ticket" })).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Rejoin queue" })
      .disabled,
  ).toBe(false);
});

test.each(["COMPLETED", "CANCELLED"])(
  "a paused queue does not allow rejoining after %s",
  async (status) => {
    respond({ ticket: { ...ticket, queueId: paused.id, status, ahead: null } });
    render(<CustomerHome userId="alice" />);
    await select(paused.name);
    await screen.findByText(/rejoin when the queue reopens/i);
    expect(screen.queryByRole("button", { name: /cancel|join/i })).toBeNull();
  },
);

describe("live ticket updates", () => {
  const called = { ...ticket, status: "CALLED", ahead: null } satisfies Ticket;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.setItem("queueflow:selectedQueue:alice", open.id);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function start(initial: Ticket | null = ticket) {
    respond({ ticket: initial });
    return act(async () => render(<CustomerHome userId="alice" />));
  }

  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  function holdNextPoll() {
    let finish!: (response: Response) => void;
    request.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    return (ticket: Ticket) =>
      act(async () => finish(Response.json({ ticket })));
  }

  test("polls every 10 seconds after joining, through Called, and stops at Completed", async () => {
    await start(null);
    await advance(30_000);
    expect(request).toHaveBeenCalledTimes(2);
    respond({ ticket });
    await act(async () => {
      fireEvent.click(joinButton());
    });
    respond({ ticket: called });
    respond({ ticket: { ...called, status: "COMPLETED" } });

    await advance(9_999);
    expect(request).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(screen.getByText("Called")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel ticket" })).toBeNull();
    await advance(10_000);
    expect(screen.getByText("Completed")).toBeTruthy();
    await advance(60_000);
    fireEvent(window, new Event("online"));
    await advance(0);
    expect(
      request.mock.calls
        .slice(3)
        .map(([url, options]) => [options?.method, url]),
    ).toEqual([
      ["GET", "https://example.test/dev/queues/q%201/tickets/me"],
      ["GET", "https://example.test/dev/queues/q%201/tickets/me"],
    ]);
  });

  test("keeps the ticket through network and server errors, caps retries and resets after recovery", async () => {
    await start();
    request.mockRejectedValueOnce(new TypeError("Offline"));
    respond({}, 503);
    respond({}, 429);
    respond({}, 503);
    respond({ ticket: { ...ticket, ahead: 2 } });
    respond({ ticket: called });
    await advance(10_000);
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByText(/retrying automatically/i)).toBeTruthy();

    for (const delay of [20_000, 40_000, 60_000, 60_000]) {
      const count = request.mock.calls.length;
      await advance(delay - 1);
      expect(request).toHaveBeenCalledTimes(count);
      await advance(1);
      expect(request).toHaveBeenCalledTimes(count + 1);
    }
    expect(screen.getByText(/2 people ahead/)).toBeTruthy();
    expect(screen.queryByText(/retrying automatically/i)).toBeNull();
    await advance(10_000);
    expect(screen.getByText("Called")).toBeTruthy();
  });

  test("pauses offline and while hidden, then refreshes immediately on return", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    await start();
    online.mockReturnValue(false);
    fireEvent(window, new Event("offline"));
    await advance(60_000);
    expect(screen.getByText(/retrying automatically/i)).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(2);
    respond({ ticket: { ...ticket, ahead: 1 } });
    online.mockReturnValue(true);
    fireEvent(window, new Event("online"));
    await advance(0);
    expect(screen.getByText(/1 person ahead/)).toBeTruthy();
    expect(screen.queryByText(/retrying automatically/i)).toBeNull();
    const finish = holdNextPoll();
    await advance(10_000);
    hidden.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(request.mock.calls[3][1]?.signal?.aborted).toBe(true);
    await advance(60_000);
    expect(request).toHaveBeenCalledTimes(4);
    respond({ ticket: { ...ticket, status: "CANCELLED", ahead: null } });
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    await advance(0);
    await finish(ticket);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    await advance(60_000);
    expect(request).toHaveBeenCalledTimes(5);
  });

  test("never overlaps a slow poll and ignores its late result after changing queues", async () => {
    await start();
    const finish = holdNextPoll();
    await advance(10_000);
    fireEvent(window, new Event("online"));
    await advance(60_000);
    expect(request).toHaveBeenCalledTimes(3);
    const signal = request.mock.calls[2][1]?.signal;
    expect(signal?.aborted).toBe(false);
    respond({ ticket: null });
    fireEvent.click(
      screen.getByRole("button", { name: "Select queue: Collections" }),
    );
    expect(signal?.aborted).toBe(true);
    await finish(called);
    await advance(60_000);
    expect(screen.getByText(/queue is paused/i)).toBeTruthy();
    expect(screen.queryByRole("article")).toBeNull();
    expect(request).toHaveBeenCalledTimes(4);
  });

  test("cancelling interrupts a poll and prevents a stale update", async () => {
    await start();
    const finish = holdNextPoll();
    await advance(10_000);
    respond({ ticket: { ...ticket, status: "CANCELLED", ahead: null } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel ticket" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm cancellation" }),
    );
    expect(request.mock.calls[2][1]?.signal?.aborted).toBe(true);
    await finish(ticket);
    await advance(30_000);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(4);
  });

  test("a rejected session stops polling and asks the customer to sign in", async () => {
    await start();
    respond({}, 401);
    await advance(10_000);
    expect(screen.getByRole("alert").textContent).toMatch(/sign in again/i);
    await advance(60_000);
    expect(request).toHaveBeenCalledTimes(3);
  });

  test("unmount clears the scheduled poll and return listeners", async () => {
    const view = await start(called);
    view.unmount();
    fireEvent(document, new Event("visibilitychange"));
    fireEvent(window, new Event("online"));
    await advance(60_000);
    expect(request).toHaveBeenCalledTimes(2);
  });
});
