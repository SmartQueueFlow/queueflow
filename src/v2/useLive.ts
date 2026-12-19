import { useEffect, useRef, useState, useEffectEvent } from "react";
import { ApiRequestError } from "../services/queueService";
import { message } from "./client";

// One request at a time. A mutation invalidates any outstanding poll, then
// fetches authoritative state even after a conflict or an uncertain response.
export function useLive<T>(
  load: (signal: AbortSignal, full: boolean) => Promise<T>,
  interval: (value: T) => number,
) {
  const [value, set] = useState<T>(),
    [notice, say] = useState(""),
    [busy, lock] = useState(false),
    [stale, mark] = useState(true);
  const read = useEffectEvent(load),
    delay = useEffectEvent(interval);
  type Task = (signal: AbortSignal) => Promise<unknown>;
  const run = useRef<(task?: Task, full?: boolean) => void>(() => {});
  useEffect(() => {
    let timer: number | undefined,
      pending: AbortController | undefined,
      writing = false,
      backoff = 5000,
      stopped = false;
    function pause() {
      window.clearTimeout(timer);
      if (!writing) {
        pending?.abort();
        pending = undefined;
      }
    }
    const refresh = async (task?: Task, full = true) => {
      if (
        stopped ||
        writing ||
        (!task && (!navigator.onLine || document.hidden || pending))
      )
        return;
      pause();
      pending = new AbortController();
      const { signal } = pending;
      writing = !!task;
      lock(writing);
      let note = "";
      if (task)
        try {
          await task(signal);
        } catch (e) {
          note = message(e);
        }
      if (signal.aborted) return;
      let next = 0;
      try {
        const data = await read(signal, full);
        if (signal.aborted) return;
        set(data);
        say(note);
        mark(false);
        next = delay(data);
        backoff = next || 5000;
      } catch (e) {
        if (signal.aborted) return;
        mark(true);
        say(note || message(e));
        if (
          e instanceof ApiRequestError &&
          [401, 403, 404].includes(e.status)
        ) {
          set(undefined);
        } else if (
          !(e instanceof ApiRequestError) ||
          [408, 409, 429, 500, 502, 503, 504].includes(e.status)
        ) {
          backoff = Math.min(backoff * 2, 60000);
          next = backoff;
        }
      } finally {
        if (!signal.aborted) {
          pending = undefined;
          writing = false;
          lock(false);
        }
      }
      if (next && !document.hidden)
        timer = window.setTimeout(() => void refresh(undefined, false), next);
    };
    run.current = refresh;
    function resume() {
      if (document.hidden) pause();
      else void refresh();
    }
    function offline() {
      pause();
      mark(true);
      say("Offline. Updates will resume when connected.");
    }
    if (!navigator.onLine) offline();
    else resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", offline);
    return () => {
      stopped = true;
      writing = false;
      pause();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", offline);
    };
  }, []);
  return {
    value,
    busy,
    stale,
    notice,
    refresh: () => run.current(),
    act: (task: Task) => run.current(task),
  };
}
