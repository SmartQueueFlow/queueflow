// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type {
  GetMyTicketResponse,
  ListQueuesResponse,
  Ticket,
} from "../shared/queue";
import App from "./LegacyApp";

vi.mock("@aws-amplify/ui-react", async (original) => ({
  ...(await original<typeof import("@aws-amplify/ui-react")>()),
  Authenticator({ children }: { children: (session: object) => ReactNode }) {
    return children({ user: { userId: "customer-1" } });
  },
}));

vi.mock("aws-amplify/auth", async (original) => ({
  ...(await original<typeof import("aws-amplify/auth")>()),
  fetchAuthSession: async () => ({
    tokens: { idToken: { payload: {}, toString: () => "mock-customer" } },
  }),
}));

vi.mock("./services/apiConfig", () => ({
  getApiBaseUrl: () => "https://example.test/dev",
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a customer joins, reloads, sees the call and completion, then rejoins", async () => {
  vi.useFakeTimers();
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", request);

  const list: ListQueuesResponse = {
    queues: [
      { id: "q1", name: "Collections", status: "PAUSED" },
      { id: "q2", name: "Reception", status: "OPEN" },
    ],
  };
  const first = {
    queueId: "q2",
    ticketId: "t42",
    number: 42,
    status: "WAITING",
    ahead: null,
  } satisfies Ticket;

  function respond(body: ListQueuesResponse | GetMyTicketResponse) {
    request.mockResolvedValueOnce(Response.json(body));
  }

  async function click(name: string) {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
  }

  async function poll(ticket: Ticket) {
    respond({ ticket });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
  }

  function expectTicket(number: number, status: string) {
    const card = screen.getByRole("article", { name: "Reception" });
    expect(card.textContent).toContain(`Ticket ${number}`);
    expect(card.textContent).toContain(status);
  }

  respond(list);
  const page = await act(async () => render(<App />));
  expect(screen.getAllByRole("listitem")).toHaveLength(2);
  expect(screen.queryByRole("tab", { name: "Staff" })).toBeNull();
  respond({ ticket: null });
  await click("Select queue: Reception");
  respond({ ticket: first });
  await click("Join queue");
  expectTicket(42, "Waiting");

  // Remount the app with only browser storage and the signed-in session retained.
  page.unmount();
  respond(list);
  respond({ ticket: { ...first, ahead: 0 } });
  await act(async () => {
    render(<App />);
  });
  expect(
    screen.getByRole("button", {
      name: "Select queue: Reception",
      pressed: true,
    }),
  ).toBeTruthy();
  expectTicket(42, "Waiting");
  expect(screen.getByText(/0 people ahead/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Join queue" })).toBeNull();

  await poll({ ...first, status: "CALLED" });
  expectTicket(42, "Called");
  expect(screen.queryByRole("button", { name: "Cancel ticket" })).toBeNull();
  await poll({ ...first, status: "COMPLETED" });
  expectTicket(42, "Completed");

  respond({ ticket: { ...first, ticketId: "t43", number: 43 } });
  await click("Rejoin queue");
  expectTicket(43, "Waiting");

  const queues = "https://example.test/dev/queues";
  const tickets = `${queues}/q2/tickets`;
  expect(
    request.mock.calls.map(([url, options]) => [options?.method, url]),
  ).toEqual([
    ["GET", queues],
    ["GET", `${tickets}/me`],
    ["POST", tickets],
    ["GET", queues],
    ["GET", `${tickets}/me`],
    ["GET", `${tickets}/me`],
    ["GET", `${tickets}/me`],
    ["POST", tickets],
  ]);
  for (const [, options] of request.mock.calls) {
    expect(new Headers(options?.headers).get("Authorization")).toBe(
      "mock-customer",
    );
  }
});
