// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
} from "@testing-library/react";
import { vi, test, expect, afterEach } from "vitest";
import Visit from "./Visit";
import { guestRequest, loadOverview } from "./guest";
vi.mock("./guest", () => ({ guestRequest: vi.fn(), loadOverview: vi.fn() }));
vi.mock("../services/apiConfig", () => ({}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});
const service = {
  company: "Bank",
  publicServiceId: "link",
  name: "Deposits",
  description: "",
  counters: [
    {
      label: "Counter 2",
      counterId: "c",
      waitingCount: 0,
      estimate: {
        estimatedAt: "",
        peopleAhead: 0,
        waitSeconds: 0,
        uncertain: false,
        basis: "Initial estimate",
      },
    },
  ],
};
test("adaptive private polling, hidden pause, immediate resume and terminal stop", async () => {
  vi.useFakeTimers();
  vi.mocked(loadOverview).mockResolvedValue(service);
  const read = vi.mocked(guestRequest);
  const respond = (peopleAhead: number, status = "WAITING") =>
    read.mockResolvedValueOnce({
      ticket: {
        status,
        estimate: { peopleAhead, waitSeconds: peopleAhead * 60 },
        displayNumber: "DEP-02-001",
        label: "Counter 2",
      },
    });
  respond(6);
  respond(2);
  respond(0);
  respond(0, "CALLED");
  respond(0, "COMPLETED");
  await act(async () => {
    render(<Visit id="link" />);
  });
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  await advance(29999);
  expect(read).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(read).toHaveBeenCalledTimes(2);
  await advance(10000);
  expect(read).toHaveBeenCalledTimes(3);
  await advance(5000);
  expect(screen.getByText(/Go to Counter 2/)).toBeTruthy();
  expect(loadOverview).toHaveBeenCalledTimes(1);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  await advance(60000);
  expect(read).toHaveBeenCalledTimes(4);
  hidden.mockReturnValue(false);
  await act(async () => {
    fireEvent(document, new Event("visibilitychange"));
  });
  expect(screen.getByText("COMPLETED")).toBeTruthy();
  await advance(120000);
  expect(read).toHaveBeenCalledTimes(5);
});
test("scan and declined confirmation perform no mutation", async () => {
  vi.mocked(loadOverview).mockResolvedValue(service);
  vi.mocked(guestRequest).mockResolvedValue({ ticket: null });
  vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<Visit id="link" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Join queue at Counter 2" }),
  );
  expect(guestRequest).toHaveBeenCalledTimes(1);
});
test("a phone-sized direct visit joins, switches with both waits and displays the latest call", async () => {
  const b = {
    ...service.counters[0],
    counterId: "b",
    label: "Counter 3",
    waitingCount: 1,
    estimate: { ...service.counters[0].estimate, waitSeconds: 300 },
  };
  vi.mocked(loadOverview).mockResolvedValue({
    ...service,
    counters: [...service.counters, b],
  });
  const first = {
    ticketId: "opaque",
    status: "WAITING",
    displayNumber: "DEP-02-001",
    version: 1,
    ...service.counters[0],
  };
  const moved = { ...first, ...b, displayNumber: "DEP-03-002", version: 2 };
  const read = vi
    .mocked(guestRequest)
    .mockResolvedValueOnce({ ticket: null })
    .mockResolvedValueOnce({ ticketId: "opaque" })
    .mockResolvedValueOnce({ ticket: first })
    .mockResolvedValueOnce({ ticketId: "opaque" })
    .mockResolvedValueOnce({ ticket: moved })
    .mockResolvedValueOnce({ ticket: { ...moved, status: "CALLED" } });
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const view = render(<Visit id="link" />);
  view.container.style.width = "375px";
  fireEvent.click(
    await screen.findByRole("button", { name: "Join queue at Counter 2" }),
  );
  await screen.findByText(first.displayNumber);
  fireEvent.click(screen.getByRole("button", { name: "Switch to Counter 3" }));
  await screen.findByText(moved.displayNumber);
  expect(confirm).toHaveBeenLastCalledWith(
    expect.stringMatching(
      /Move to Counter 3.*lose your current position.*You’re next.*5 min/s,
    ),
  );
  expect(read.mock.calls[3][1]).toBe("/tickets/opaque/switch");
  expect(read.mock.calls[3][3]).toEqual({
    sourceCounterId: "c",
    targetCounterId: "b",
    version: 1,
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await screen.findByText("Go to Counter 3 now");
  expect(screen.queryByText("Cancel ticket")).toBeNull();
});
