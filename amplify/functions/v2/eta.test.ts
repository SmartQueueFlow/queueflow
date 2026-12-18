import { test, expect, vi, afterEach } from "vitest";
import { calculate, observe, recent, accuracy } from "./eta";
import type { Ticket } from "./tickets";
const now = "2026-01-01T00:02:00.000Z";
const samples = Array.from({ length: 5 }, (_, i) => ({
  ticketId: String(i),
  duration: 300,
  delay: 30,
  at: now,
}));
const current = {
  status: "IN_SERVICE",
  serviceStartedAt: "2026-01-01T00:00:00.000Z",
} as Ticket;
afterEach(() => vi.useRealTimers());
test("14 minute worked example, busy front, gaps and empirical residuals", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(now));
  const result = (ahead: number) =>
    calculate(300, samples, samples, ahead, current);
  expect(result(2).waitSeconds).toBe(840);
  expect(result(1).waitSeconds).toBe(510);
  expect(result(0).waitSeconds).toBe(180);
  expect(
    calculate(300, samples.slice(0, 4), samples, 2, current).waitSeconds,
  ).toBe(840);
  vi.advanceTimersByTime(600000);
  expect(result(0)).toMatchObject({ waitSeconds: 60, uncertain: true });
});
test("uses service prior only after five samples, handles unavailable and stale slots", () => {
  expect(calculate(120, [], [], 0).waitSeconds).toBe(0);
  expect(calculate(120, [], samples.slice(1), 1).waitSeconds).toBe(120);
  expect(calculate(120, [], samples, 1).waitSeconds).toBe(300);
  expect(calculate(120, [], [], 0, undefined, false).waitSeconds).toBeNull();
  expect(
    calculate(120, [], [], 1, { status: "COMPLETED" } as Ticket).waitSeconds,
  ).toBeNull();
  expect(
    calculate(
      120,
      samples,
      [],
      0,
      { status: "CALLED", calledAt: now } as Ticket,
      true,
      Date.parse(now) + 10000,
    ).waitSeconds,
  ).toBe(230);
});
test("preserves long completions, computes signed error from the latest entry and bounds distinct samples", () => {
  const t = {
    ...current,
    ticketId: "t",
    status: "COMPLETED",
    entryEstimate: 60,
    enteredCounterAt: "2025-12-31T23:59:00Z",
    calledAt: "2025-12-31T23:59:30Z",
    completedAt: "2026-01-02T00:00:00Z",
  } as Ticket;
  expect(observe(t)).toMatchObject({ duration: 86400, delay: 30, error: 30 });
  expect(accuracy([observe(t)!, { ...samples[0], error: -10 }])).toEqual({
    count: 2,
    bias: 10,
    meanAbsoluteError: 20,
  });
  expect(observe({ ...t, status: "NO_SHOW" })).toBeUndefined();
  expect(observe({ ...t, completedAt: t.serviceStartedAt })).toBeUndefined();
  expect(observe({ ...t, serviceStartedAt: undefined })).toBeUndefined();
  expect(recent([...samples, ...samples], 30)).toHaveLength(5);
  expect(recent(samples, 3)).toHaveLength(3);
});
