import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@aws-amplify/ui-react";
import type { GetServiceResponse, TicketResponse } from "../../shared/queue";
import { ApiRequestError, apiRequest } from "../services/queueService";
import styles from "./StaffCounter.module.css";

export type CounterAction = "next" | "complete";

interface Props {
  queueId: string;
  disabled: boolean;
  action: CounterAction | null;
  onAction: (action: CounterAction | null) => void;
  onDenied: (reason: "expired" | "forbidden") => void;
}

function validSnapshot(data: GetServiceResponse | undefined, queueId: string) {
  if (!data || !Number.isSafeInteger(data.waitingCount) || data.waitingCount < 0) return false;
  const ticket = data.current;
  return (
    ticket === null ||
    (ticket?.queueId === queueId &&
      ticket.status === "CALLED" &&
      typeof ticket.ticketId === "string" &&
      !!ticket.ticketId.trim() &&
      Number.isSafeInteger(ticket.number) &&
      ticket.number > 0 &&
      ticket.ahead === null)
  );
}

export default function StaffCounter({
  queueId,
  disabled,
  action,
  onAction,
  onDenied,
}: Props) {
  const path = `/queues/${encodeURIComponent(queueId)}`;
  const [snapshot, setSnapshot] = useState<GetServiceResponse>();
  const [notice, setNotice] = useState<string>();
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);

  const refresh = useCallback(
    (message?: string) => {
      if (document.hidden || read.current || write.current) return;
      const controller = new AbortController();
      read.current = controller;
      const { signal } = controller;
      return apiRequest<GetServiceResponse>(`${path}/service`, { signal })
        .then(({ data }) => {
          if (signal.aborted) return;
          if (!validSnapshot(data, queueId)) throw new Error("Invalid service snapshot");
          setSnapshot(data);
          setNotice(message);
        })
        .catch((error) => {
          if (signal.aborted) return;
          if (
            error instanceof ApiRequestError &&
            (error.status === 401 || error.status === 403)
          ) {
            onDenied(error.status === 401 ? "expired" : "forbidden");
            return;
          }
          setSnapshot(undefined);
          setNotice("Couldn’t load the counter. Refresh to check the latest ticket.");
        })
        .finally(() => {
          if (!signal.aborted) read.current = null;
        });
    },
    [path, queueId, onDenied],
  );

  useEffect(() => {
    function visibilityChanged() {
      if (document.hidden) {
        read.current?.abort();
        read.current = null;
        setSnapshot(undefined);
        setNotice(undefined);
      } else {
        void refresh();
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      read.current?.abort();
      read.current = null;
      write.current?.abort();
    };
  }, [refresh]);

  const current = snapshot?.current;
  const locked = disabled || action !== null || !snapshot;
  const canCall = !locked && !current && snapshot.waitingCount > 0;
  const canComplete = !locked && !!current;

  async function serve(operation: CounterAction) {
    if (write.current || (operation === "next" ? !canCall : !canComplete)) return;
    // A poll started before the write must never replace its follow-up snapshot.
    read.current?.abort();
    read.current = null;
    const controller = new AbortController();
    write.current = controller;
    onAction(operation);
    setNotice(undefined);
    const endpoint = current
      ? `tickets/${encodeURIComponent(current.ticketId)}/complete`
      : "next";
    let message: string | undefined;
    try {
      await apiRequest<TicketResponse>(`${path}/${endpoint}`, {
        method: "POST",
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = error instanceof ApiRequestError ? error.status : undefined;
      if (status === 401 || status === 403) {
        onDenied(status === 401 ? "expired" : "forbidden");
        return;
      }
      message =
        status === 409
          ? "The queue changed. Check the latest counter before continuing."
          : "Couldn’t confirm the action. Check the latest counter before trying again.";
    }
    if (controller.signal.aborted) return;
    write.current = null;
    await refresh(message);
    onAction(null);
  }

  return (
    <section className={styles.counter} aria-label="Service counter">
      <div role="status" aria-atomic="true">
        {snapshot ? (
          <dl className={styles.metrics}>
            <div>
              <dt>Now serving</dt>
              <dd>{current ? `#${current.number}` : "None"}</dd>
            </div>
            <div>
              <dt>Waiting</dt>
              <dd>{snapshot.waitingCount}</dd>
            </div>
          </dl>
        ) : (
          !notice && "Loading counter…"
        )}
      </div>
      {notice && <p role="alert">{notice}</p>}
      <div className={styles.actions}>
        <Button
          variation={current ? undefined : "primary"}
          isDisabled={!canCall}
          isLoading={action === "next"}
          loadingText="Calling…"
          onClick={() => serve("next")}
        >
          Call next
        </Button>
        <Button
          variation={current ? "primary" : undefined}
          isDisabled={!canComplete}
          isLoading={action === "complete"}
          loadingText="Completing…"
          onClick={() => serve("complete")}
        >
          Complete
        </Button>
      </div>
    </section>
  );
}
