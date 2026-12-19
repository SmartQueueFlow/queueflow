import { useEffect, useState } from "react";
import { ApiRequestError, apiRequest } from "../services/queueService";
import type { Page } from "../../shared/v2";
export type Method = "POST" | "PATCH" | "PUT" | "DELETE";
export async function send<T>(
  path: string,
  method: Method,
  body: object,
  requestKey = crypto.randomUUID(),
) {
  const run = () => apiRequest<T>(path, { method, body, requestKey });
  const response = await run().catch((e) => {
    if (e instanceof TypeError) return run();
    throw e;
  });
  return response.data!;
}
export async function all<T>(path: string, signal: AbortSignal) {
  const rows: T[] = [];
  let cursor = "";
  do {
    const { data } = await apiRequest<Page<T>>(
      path +
        (cursor
          ? (path.includes("?") ? "&" : "?") +
            "cursor=" +
            encodeURIComponent(cursor)
          : ""),
      { signal },
    );
    rows.push(...data!.items);
    cursor = data!.cursor ?? "";
  } while (cursor);
  return rows;
}
export const message = (e: unknown) =>
  e instanceof ApiRequestError
    ? e.message
    : "Couldn’t confirm this request. Refresh before retrying.";
export function useList<T>(path: string, refresh: number) {
  const [result, set] = useState<{
    path: string;
    refresh: number;
    items: T[];
    error: string;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    if (path)
      void all<T>(path, signal)
        .then((rows) => {
          if (!signal.aborted) set({ items: rows, path, refresh, error: "" });
        })
        .catch((e) => {
          if (!signal.aborted)
            set({ items: [], path, refresh, error: message(e) });
        });
    return () => controller.abort();
  }, [path, refresh]);
  return result?.path === path && result.refresh === refresh
    ? { ...result, loading: false }
    : { items: [] as T[], error: "", loading: !!path };
}
export function useChanges(onReload?: () => void) {
  const [revision, reload] = useState(0),
    [busy, lock] = useState(false),
    [notice, report] = useState("");
  const refresh = () => {
    onReload?.();
    reload((n) => n + 1);
  };
  async function change(task: () => Promise<unknown>) {
    if (busy) return;
    lock(true);
    report("");
    try {
      await task();
      report("Saved.");
      refresh();
    } catch (e) {
      report(message(e));
      if (e instanceof ApiRequestError && e.status === 409) refresh();
    } finally {
      lock(false);
    }
  }
  return { revision, busy, notice, change, refresh, clear: () => report("") };
}
