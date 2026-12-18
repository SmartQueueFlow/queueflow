// @vitest-environment jsdom
import { test, vi, expect, afterEach } from "vitest";
import { guestRequest, credential } from "./guest";
vi.mock("../services/apiConfig", () => ({
  getApiBaseUrl: () => "https://example.org/dev",
}));
vi.mock("aws-amplify/auth", () => ({
  fetchAuthSession: vi.fn(() => {
    throw Error();
  }),
}));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});
test("browser credential is stable across retries and scoped to service", async () => {
  Object.defineProperty(navigator, "locks", {
    value: { request: (_k: string, fn: () => string) => Promise.resolve(fn()) },
    configurable: true,
  });
  const token = await credential("s");
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  expect(await credential("b")).not.toBe(token);
  const request = vi
    .fn()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal("fetch", request);
  await guestRequest("s", "/tickets", new AbortController().signal, {
    counterId: "c",
  });
  expect(request).toHaveBeenCalledTimes(2);
  for (const [url, { headers }] of request.mock.calls) {
    expect(url).not.toContain(token);
    expect(headers.get("X-Guest-Token")).toBe(token);
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.get("Idempotency-Key")).toBe(
      request.mock.calls[0][1].headers.get("Idempotency-Key"),
    );
  }
  expect(await credential("s", token)).not.toBe(token);
});
