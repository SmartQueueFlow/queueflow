import { useEffect, useEffectEvent } from "react";
import type { Ticket } from "../../shared/queue";
import { ApiRequestError, getMyTicket } from "../services/queueService";

const interval = 10_000;
const maxDelay = 60_000;

function activeQueueId(ticket: Ticket | null) {
  if (ticket?.status === "WAITING" || ticket?.status === "CALLED") {
    return ticket.queueId;
  }
}

function isTemporary(error: unknown) {
  // Network failures may occur before an HTTP response is available.
  if (!(error instanceof ApiRequestError)) return true;
  return [408, 429, 500, 502, 503, 504].includes(error.status);
}

interface PollingCallbacks {
  onUpdate: (ticket: Ticket | null) => void;
  onRetry: () => void;
  onFailure: (error: unknown) => void;
}

export function useTicketPolling(
  ticket: Ticket | null,
  callbacks: PollingCallbacks,
) {
  const queueId = activeQueueId(ticket);
  const update = useEffectEvent(callbacks.onUpdate);
  const retry = useEffectEvent(callbacks.onRetry);
  const fail = useEffectEvent(callbacks.onFailure);

  useEffect(() => {
    if (!queueId) return;
    let timer: number | undefined;
    let pending: AbortController | undefined;
    let delay = interval;

    function pause() {
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
    }

    const refresh = async () => {
      if (document.hidden || !navigator.onLine || pending) return;
      window.clearTimeout(timer);
      pending = new AbortController();
      const { signal } = pending;
      try {
        const { ticket } = await getMyTicket(queueId, signal);
        if (signal.aborted) return;
        update(ticket);
        if (!activeQueueId(ticket)) return;
        delay = interval;
      } catch (error) {
        if (signal.aborted) return;
        if (!isTemporary(error)) {
          fail(error);
          return;
        }
        retry();
        delay = Math.min(delay * 2, maxDelay);
      } finally {
        // An aborted request can settle after a new one has already started.
        if (!signal.aborted) pending = undefined;
      }
      timer = window.setTimeout(refresh, delay);
    };

    function offline() {
      pause();
      retry();
    }

    function visibilityChanged() {
      if (document.hidden) pause();
      else void refresh();
    }

    if (!navigator.onLine) retry();
    else if (!document.hidden) {
      timer = window.setTimeout(refresh, interval);
    }
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("offline", offline);
    window.addEventListener("online", refresh);
    return () => {
      pause();
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", refresh);
    };
  }, [queueId]);
}
