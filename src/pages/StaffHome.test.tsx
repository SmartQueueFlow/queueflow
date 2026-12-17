// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  vi.stubGlobal("fetch", request.mockReset());
});

afterEach(() => {
  cleanup();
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
