// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { apiRequest } from "../services/queueService";
import Desk from "./Desk";

vi.mock("../services/queueService", () => ({ apiRequest: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function snapshot(status: string, current?: string) {
  return {
    status: 200,
    data: {
      snapshot: {
        service: { name: "Payments", status: "OPEN" },
        counter: {
          counterId: "a",
          serviceId: "s",
          label: "Counter A",
          status,
          version: 7,
          waitingCount: 2,
        },
        current: current
          ? {
              ticketId: "t",
              status: current,
              displayNumber: "PAY-01-003",
              updatedAt: "2026-01-01T12:00:00Z",
              version: 4,
            }
          : null,
        waitedSeconds: current ? 152 : undefined,
      },
    },
  };
}

test("pausing sends the counter version and still allows serving the waiting line", async () => {
  const request = vi.mocked(apiRequest);
  request
    .mockResolvedValueOnce(snapshot("OPEN"))
    .mockResolvedValueOnce({ status: 200, data: {} })
    .mockResolvedValueOnce(snapshot("PAUSED"));
  render(<Desk />);
  fireEvent.click(await screen.findByRole("button", { name: "Pause counter" }));
  await screen.findByRole("button", { name: "Resume counter" });
  expect(request).toHaveBeenNthCalledWith(
    2,
    "/work/services/s/counters/a",
    expect.objectContaining({
      method: "PATCH",
      body: { version: 7, status: "PAUSED" },
      requestKey: expect.any(String),
    }),
  );
  expect(
    (screen.getByRole("button", { name: "Call next" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test("the called ticket can start service, and completion replaces the call controls", async () => {
  const request = vi.mocked(apiRequest);
  request
    .mockResolvedValueOnce(snapshot("OPEN", "CALLED"))
    .mockResolvedValueOnce({ status: 200, data: {} })
    .mockResolvedValueOnce(snapshot("OPEN", "IN_SERVICE"));
  render(<Desk />);
  await screen.findByText("2 min 32 sec");
  expect(
    (screen.getByRole("button", { name: "No-show" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(screen.queryByText("Complete service")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Start service" }));
  await screen.findByRole("button", { name: "Complete service" });
  expect(request).toHaveBeenNthCalledWith(
    2,
    "/staff/counters/a/tickets/t/start",
    expect.objectContaining({ method: "POST", body: { version: 4 } }),
  );
  expect(screen.queryByText("Recall")).toBeNull();
});
