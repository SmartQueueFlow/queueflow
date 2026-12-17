// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { Ticket } from "../../shared/queue";
import TicketCard from "./TicketCard";

const waiting = {
  ticketId: "ticket-internal",
  queueId: "queue-internal",
  number: 42,
  status: "WAITING",
  ahead: 2,
} satisfies Ticket;

afterEach(cleanup);

test.each([
  [0, "0 people ahead."],
  [1, "1 person ahead."],
  [2, "2 people ahead."],
] as const)("shows a waiting ticket with %i ahead", (ahead, count) => {
  render(<TicketCard queueName="Reception" ticket={{ ...waiting, ahead }} />);

  const card = screen.getByRole("article", { name: "Reception" });
  const status = within(card).getByRole("status");
  expect(status.textContent).toContain("Ticket 42");
  expect(status.textContent).toContain("Waiting");
  expect(status.textContent).toContain(count);
  expect(status.textContent).not.toContain(waiting.ticketId);
  expect(status.textContent).not.toContain(waiting.queueId);
});

test("an unknown count does not imply first place", () => {
  render(
    <TicketCard queueName="Reception" ticket={{ ...waiting, ahead: null }} />,
  );
  const status = screen.getByRole("status");
  expect(status.textContent).toContain(
    "Please wait for your number to be called.",
  );
  expect(status.textContent).not.toMatch(/ahead|null|undefined/i);
});

test.each([
  ["CALLED", "Called", "Please go to the counter now."],
  ["COMPLETED", "Completed", "Your visit is complete."],
  ["CANCELLED", "Cancelled", "This ticket is no longer in the queue."],
] as const)(
  "shows the %s message without a waiting count",
  (status, label, message) => {
    const ticket: Ticket = { ...waiting, status, ahead: null };
    render(<TicketCard queueName="Reception" ticket={ticket} />);

    const card = screen.getByRole("article", { name: "Reception" });
    expect(within(card).getByText(label)).toBeTruthy();
    expect(within(card).getByText(message)).toBeTruthy();
    expect(card.textContent).toContain("Ticket 42");
    expect(card.textContent).not.toMatch(/ahead|waiting/i);
  },
);

test("updates the same polite live region without moving focus", () => {
  function view(ticket: Ticket) {
    return (
      <>
        <button>Refresh</button>
        <TicketCard queueName="Reception" ticket={ticket} />
      </>
    );
  }

  const { rerender } = render(view(waiting));
  const button = screen.getByRole("button");
  button.focus();
  const region = screen.getByRole("status");
  expect(region.getAttribute("aria-live")).toBe("polite");
  expect(region.getAttribute("aria-atomic")).toBe("true");

  rerender(view({ ...waiting, ahead: 0 }));
  expect(region.textContent).toContain("0 people ahead.");
  expect(document.activeElement).toBe(button);

  rerender(view({ ...waiting, status: "CALLED", ahead: null }));
  expect(screen.getByRole("status")).toBe(region);
  expect(region.textContent).toContain("Called");
  expect(region.textContent).not.toContain("ahead");
  expect(document.activeElement).toBe(button);
});
