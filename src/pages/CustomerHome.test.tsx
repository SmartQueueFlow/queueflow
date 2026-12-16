// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { fetchAuthSession } from "aws-amplify/auth";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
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
