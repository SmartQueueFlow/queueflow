import type { PublicService } from "../../shared/v2";
import { getApiBaseUrl } from "../services/apiConfig";
import { ApiRequestError } from "../services/queueService";

// Web Locks serializes the entire read/create operation across same-origin tabs.
// If secure storage or locks are unavailable, fail closed before issuing tickets.
export function credential(service: string, expired?: string) {
  if (!navigator.locks)
    throw new ApiRequestError(
      400,
      "STORAGE_UNAVAILABLE",
      "Open this link in a modern browser with secure storage enabled.",
    );
  const key = "queueflow:guest:" + service;
  return navigator.locks.request(key, () => {
    const saved = localStorage.getItem(key);
    if (saved && saved !== expired && /^[a-f0-9]{64}$/.test(saved))
      return saved;
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    localStorage.setItem(key, token);
    return token;
  });
}
export async function guestRequest<T>(
  service: string,
  path: string,
  signal: AbortSignal,
  body?: object,
): Promise<T> {
  const base = getApiBaseUrl();
  if (new URL(base).protocol !== "https:") throw Error("HTTPS required");
  const headers = new Headers();
  const token = path.startsWith("/tickets")
    ? await credential(service)
    : undefined;
  if (token) headers.set("X-Guest-Token", token);
  if (body) {
    headers.set("Idempotency-Key", crypto.randomUUID());
    headers.set("Content-Type", "application/json");
  }
  const run = () =>
    fetch(base + "/public/services/" + encodeURIComponent(service) + path, {
      headers,
      signal,
      body: JSON.stringify(body),
      method: body ? "POST" : "GET",
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
    });
  const response = await run().catch((e) => {
    if (!signal.aborted && body && e instanceof TypeError) return run();
    throw e;
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && token && data.code === "UNAUTHENTICATED")
      await credential(service, token);
    throw new ApiRequestError(
      response.status,
      data.code,
      data.message || "Service unavailable.",
    );
  }
  return data;
}
export async function loadOverview(service: string, signal: AbortSignal) {
  const result = await guestRequest<PublicService>(service, "", signal);
  while (result.cursor) {
    const page = await guestRequest<PublicService>(
      service,
      "?cursor=" + encodeURIComponent(result.cursor),
      signal,
    );
    result.counters.push(...page.counters);
    result.cursor = page.cursor;
  }
  return result;
}
