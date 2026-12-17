// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Queue } from "../../shared/queue";
import StaffHome from "./StaffHome";

vi.mock("../services/apiConfig", () => ({
  getApiBaseUrl: () => "https://example.test/dev",
}));
vi.mock("aws-amplify/auth", async (original) => ({
  ...(await original<typeof import("aws-amplify/auth")>()),
  fetchAuthSession: async () => ({ tokens: { idToken: "mock-id" } }),
}));

const request = vi.fn<typeof fetch>();
const snapshots = vi.fn<typeof fetch>();
const empty = { current: null, waitingCount: 0 };
const open: Queue = { id: "q /1", name: "Reception", status: "OPEN" };
const paused: Queue = { id: "q2", name: "Collections", status: "PAUSED" };
const url = "https://example.test/dev/queues";

function respond(body: unknown, status = 200) {
  request.mockResolvedValueOnce(Response.json(body, { status }));
}

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

async function load(queues: Queue[] = [open, paused]) {
  respond({ queues });
  render(<StaffHome />);
  return screen.findByRole<HTMLInputElement>("textbox", { name: "Queue name" });
}

beforeEach(() => {
  request.mockReset();
  snapshots.mockReset().mockImplementation(async () => Response.json(empty));
  vi.stubGlobal("fetch", (path: string, options: RequestInit) =>
    path.endsWith("/service") ? snapshots(path, options) : request(path, options),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("creates once with a trimmed name and selects the server queue", async () => {
  const input = await load([]);
  expect(screen.getByText(/no queues yet/i)).toBeTruthy();
  let finish!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  fireEvent.change(input, { target: { value: "  Reception  " } });
  const create = button("Create queue");
  fireEvent.click(create);
  fireEvent.click(create);
  expect(button("Creating…").disabled).toBe(true);
  expect(input.disabled).toBe(true);
  expect(button("Refresh").disabled).toBe(true);
  await act(async () => finish(Response.json({ queue: open }, { status: 201 })));
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(
    url,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ name: "Reception" }),
    }),
  );
  expect(input.value).toBe("");
  expect(button("Select queue: Reception").getAttribute("aria-pressed")).toBe("true");
  expect(button("Pause queue").disabled).toBe(false);
});

test("rejects blank and overlong names locally and accepts 80 Unicode characters", async () => {
  const input = await load();
  for (const name of ["   ", "x".repeat(81)]) {
    fireEvent.change(input, { target: { value: name } });
    fireEvent.click(button("Create queue"));
    expect(screen.getByRole("alert").textContent).toMatch(/1–80/);
  }
  expect(request).toHaveBeenCalledTimes(1);
  const name = "🟢".repeat(80);
  respond({ queue: { ...open, id: "new", name } }, 201);
  fireEvent.change(input, { target: { value: ` ${name} ` } });
  fireEvent.click(button("Create queue"));
  await screen.findByRole("heading", { name });
  expect(screen.queryByRole("alert")).toBeNull();
});

test("pauses and reopens only the selected queue and keeps its ID on refresh", async () => {
  await load([paused, open]);
  fireEvent.click(button("Select queue: Reception"));
  expect(button("Select queue: Collections").getAttribute("aria-pressed")).toBe("false");
  respond({ queue: { ...open, status: "PAUSED" } });
  fireEvent.click(button("Pause queue"));
  expect(button("Pausing…").disabled).toBe(true);
  expect(button("Select queue: Collections").disabled).toBe(true);
  await screen.findByText(/existing tickets can still be served/i);
  expect(screen.getAllByText("Paused")).toHaveLength(2);
  respond({ queue: open });
  fireEvent.click(button("Reopen queue"));
  expect(button("Reopening…").disabled).toBe(true);
  await screen.findByText(/admissions open/i);
  expect(
    request.mock.calls
      .slice(1)
      .map(([path, options]) => [path, options?.method, options?.body]),
  ).toEqual([
    [url + "/q%20%2F1", "PATCH", '{"status":"PAUSED"}'],
    [url + "/q%20%2F1", "PATCH", '{"status":"OPEN"}'],
  ]);
  respond({ queues: [paused, { ...open, name: "Front desk" }] });
  fireEvent.click(button("Refresh"));
  await screen.findByRole("heading", { name: "Front desk" });
  expect(button("Select queue: Front desk").getAttribute("aria-pressed")).toBe("true");
});

test("retries a failed list request and a failed change without optimistic status changes", async () => {
  request.mockRejectedValueOnce(new Error("offline"));
  render(<StaffHome />);
  expect(screen.getByRole("status").textContent).toMatch(/loading queues/i);
  await screen.findByRole("alert");
  respond({ queues: [open] });
  fireEvent.click(button("Retry"));
  respond({}, 500);
  fireEvent.click(await screen.findByRole("button", { name: "Pause queue" }));
  await screen.findByRole("alert");
  expect(screen.getByText("Open")).toBeTruthy();
  respond({ queue: { ...open, status: "PAUSED" } });
  fireEvent.click(button("Retry"));
  await screen.findByRole("button", { name: "Reopen queue" });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});

test("keeps the name after an unconfirmed creation and only retries on request", async () => {
  const input = await load([]);
  fireEvent.change(input, { target: { value: open.name } });
  request.mockResolvedValueOnce(new Response(null, { status: 204 }));
  fireEvent.click(button("Create queue"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/refresh/i);
  expect(input.value).toBe(open.name);
  expect(request).toHaveBeenCalledTimes(2);
  respond({ queue: open }, 201);
  fireEvent.click(button("Retry"));
  await screen.findByRole("heading", { name: open.name });
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a gateway 403 removes staff controls and explains the required access", async () => {
  await load();
  request.mockResolvedValueOnce(new Response("Forbidden", { status: 403 }));
  fireEvent.click(button("Pause queue"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/staff access/i);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

test("leaving Staff home aborts an outstanding admissions request", async () => {
  respond({ queues: [paused] });
  request.mockReturnValueOnce(new Promise(() => {}));
  const { unmount } = render(<StaffHome />);
  const reopen = await screen.findByRole("button", { name: "Reopen queue" });
  await act(async () => {
    fireEvent.click(reopen);
  });
  const signal = request.mock.calls[1][1]?.signal;
  expect(signal?.aborted).toBe(false);
  unmount();
  expect(signal?.aborted).toBe(true);
});

const called = {
  ticketId: "t /7",
  queueId: open.id,
  number: 7,
  status: "CALLED",
  ahead: null,
};

function counter() {
  return within(screen.getByRole("region", { name: "Service counter" }));
}

function snapshot(waitingCount: number, current: typeof called | null = null) {
  snapshots.mockResolvedValueOnce(Response.json({ current, waitingCount }));
}

function delaySnapshot() {
  let resolve!: (response: Response) => void;
  snapshots.mockReturnValueOnce(
    new Promise<Response>((finish) => {
      resolve = finish;
    }),
  );
  return resolve;
}

test("an empty counter shows no number and disables both actions", async () => {
  await load();
  await counter().findByText("None");
  expect(counter().getByText("0")).toBeTruthy();
  expect(button("Call next").disabled).toBe(true);
  expect(button("Complete").disabled).toBe(true);
  expect(snapshots).toHaveBeenCalledWith(
    url + "/q%20%2F1/service",
    expect.objectContaining({ method: "GET" }),
  );
});

test("a paused queue drains by keyboard-accessible buttons and stays locked through refresh", async () => {
  const ticket = { ...called, queueId: paused.id };
  snapshot(1);
  await load([paused]);
  await counter().findByText("1");
  const call = button("Call next");
  call.focus();
  expect(document.activeElement).toBe(call);
  expect(call.type).toBe("button");
  const finishRead = delaySnapshot();
  respond({ ticket });
  await act(async () => {
    call.click();
    call.click();
  });
  expect(button("Calling…").disabled).toBe(true);
  expect(button("Complete").disabled).toBe(true);
  expect(button("Refresh").disabled).toBe(true);
  expect(snapshots).toHaveBeenCalledTimes(2);
  await act(async () => finishRead(Response.json({ current: ticket, waitingCount: 0 })));
  expect(counter().getByText("#7")).toBeTruthy();
  expect(button("Call next").disabled).toBe(true);
  const complete = button("Complete");
  complete.focus();
  expect(document.activeElement).toBe(complete);
  expect(complete.type).toBe("button");
  respond({ ticket: { ...ticket, status: "COMPLETED" } });
  fireEvent.click(complete);
  fireEvent.click(complete);
  expect(button("Completing…").disabled).toBe(true);
  await counter().findByText("None");
  expect(button("Complete").disabled).toBe(true);
  expect(button("Reopen queue").disabled).toBe(false);
  expect(
    request.mock.calls
      .slice(1)
      .map(([path, options]) => [path, options?.method, options?.body]),
  ).toEqual([
    [url + "/q2/next", "POST", undefined],
    [url + "/q2/tickets/t%20%2F7/complete", "POST", undefined],
  ]);
  expect(snapshots).toHaveBeenCalledTimes(3);
});

test.each(["Call next", "Complete"])(
  "%s refreshes after a competing operator wins without retrying the write",
  async (action) => {
    snapshot(2, action === "Complete" ? called : null);
    await load();
    await counter().findByText("2");
    respond({ code: "CONFLICT" }, 409);
    snapshot(1, { ...called, ticketId: "winner", number: 9 });
    fireEvent.click(button(action));
    expect((await counter().findByRole("alert")).textContent).toMatch(/queue changed/i);
    expect(counter().getByText("#9")).toBeTruthy();
    expect(counter().getByText("1")).toBeTruthy();
    expect(button("Call next").disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(snapshots).toHaveBeenCalledTimes(2);
  },
);

test("a late response for the previous queue cannot replace the selected counter", async () => {
  const finishLate = delaySnapshot();
  snapshot(4);
  await load();
  fireEvent.click(button("Select queue: Collections"));
  await counter().findByText("4");
  expect(snapshots.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(snapshots.mock.calls[1][0]).toBe(url + "/q2/service");
  await act(async () => finishLate(Response.json({ current: called, waitingCount: 1 })));
  expect(counter().queryByText("#7")).toBeNull();
  expect(counter().getByText("4")).toBeTruthy();
});

test("polls only while visible, skips overlapping reads and refreshes on return", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  snapshot(1);
  await load();
  await counter().findByText("1");
  const finishLate = delaySnapshot();
  await act(async () => vi.advanceTimersByTimeAsync(20_000));
  expect(snapshots).toHaveBeenCalledTimes(2);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(snapshots.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => vi.advanceTimersByTimeAsync(30_000));
  expect(snapshots).toHaveBeenCalledTimes(2);
  snapshot(0, called);
  hidden.mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  await counter().findByText("#7");
  await act(async () => finishLate(Response.json(empty)));
  expect(counter().getByText("#7")).toBeTruthy();
  cleanup();
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(snapshots).toHaveBeenCalledTimes(3);
});

test("a slow poll cannot overwrite the snapshot after a call", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  snapshot(2);
  await load();
  await counter().findByText("2");
  const finishLate = delaySnapshot();
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  respond({ ticket: called });
  snapshot(1, called);
  fireEvent.click(button("Call next"));
  await counter().findByText("#7");
  expect(snapshots.mock.calls[1][1]?.signal?.aborted).toBe(true);
  await act(async () => finishLate(Response.json(empty)));
  expect(counter().getByText("#7")).toBeTruthy();
});

test("a mismatched current ticket disables actions until a valid poll arrives", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  snapshot(1, { ...called, queueId: paused.id });
  await load();
  await counter().findByRole("alert");
  expect(counter().queryByText("#7")).toBeNull();
  expect(button("Complete").disabled).toBe(true);
  expect(button("Call next").disabled).toBe(true);
  snapshot(1);
  await act(async () => vi.advanceTimersByTimeAsync(10_000));
  expect(button("Call next").disabled).toBe(false);
  expect(counter().queryByRole("alert")).toBeNull();
});

test("revoked Staff access stops polling and removes controls", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  snapshot(1);
  await load();
  await counter().findByText("1");
  respond({}, 403);
  fireEvent.click(button("Call next"));
  expect((await screen.findByRole("alert")).textContent).toMatch(/staff access/i);
  expect(screen.queryByRole("button")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(20_000));
  expect(snapshots).toHaveBeenCalledTimes(1);
});
