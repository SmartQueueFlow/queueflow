import { useEffect, useRef, useState } from "react";
import { Button, Flex, Heading, Loader } from "@aws-amplify/ui-react";
import type { Queue, Ticket } from "../../shared/queue";
import TicketCard from "../components/TicketCard";
import {
  ApiRequestError,
  getMyTicket,
  getQueues,
  joinQueue,
} from "../services/queueService";
import styles from "./CustomerHome.module.css";

type QueueList =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; queues: Queue[] };

function requestMessage(error: unknown, fallback: string) {
  return error instanceof ApiRequestError && error.status === 401
    ? "Your session has expired. Sign out and sign in again."
    : fallback;
}

export default function CustomerHome({ userId }: { userId?: string }) {
  const [list, setList] = useState<QueueList>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [joinConflict, setJoinConflict] = useState(false);
  const storageKey = userId ? `queueflow:selectedQueue:${userId}` : undefined;
  const [selectedId, setSelectedId] = useState(() => {
    try {
      return storageKey
        ? (localStorage.getItem(storageKey) ?? undefined)
        : undefined;
    } catch {
      return undefined;
    }
  });
  const selectedQueue =
    list.status === "ready"
      ? list.queues.find((queue) => queue.id === selectedId)
      : undefined;

  useEffect(() => {
    if (!storageKey) return;
    try {
      if (selectedId) localStorage.setItem(storageKey, selectedId);
      else localStorage.removeItem(storageKey);
    } catch {
      // Selection still works in memory when browser storage is disabled.
    }
  }, [storageKey, selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getQueues(signal)
      .then(({ queues }) => {
        if (signal.aborted) return;
        setList({ status: "ready", queues });
        setSelectedId((id) =>
          queues.some((queue) => queue.id === id) ? id : undefined,
        );
      })
      .catch((error) => {
        if (signal.aborted) return;
        setList({
          status: "error",
          message: requestMessage(
            error,
            "We couldn’t load the queues. Please try again.",
          ),
        });
      });
    return () => controller.abort();
  }, [attempt]);

  function refresh(afterConflict = false) {
    setJoinConflict(afterConflict);
    setList({ status: "loading" });
    setAttempt((previous) => previous + 1);
  }

  return (
    <>
      <Flex
        justifyContent="space-between"
        alignItems="center"
        wrap="wrap"
        marginBottom="1.25rem"
      >
        <Heading level={2} fontSize="1.4rem">
          Service queues
        </Heading>
        <Button
          size="small"
          onClick={() => refresh()}
          isDisabled={list.status === "loading"}
        >
          {list.status === "error" ? "Retry" : "Refresh"}
        </Button>
      </Flex>

      {list.status === "loading" && (
        <p className={styles.notice} role="status">
          <Loader aria-hidden="true" /> Loading queues…
        </p>
      )}
      {list.status === "error" && (
        <p className={styles.notice} role="alert">
          {list.message}
        </p>
      )}
      {selectedQueue && (
        <QueueTicket
          key={selectedQueue.id}
          queue={selectedQueue}
          afterConflict={joinConflict}
          onConflict={() => refresh(true)}
        />
      )}
      {list.status === "ready" &&
        (list.queues.length === 0 ? (
          <p className={styles.notice} role="status">
            No queues are available yet.
          </p>
        ) : (
          <ul className={styles.grid} aria-label="Service queues">
            {list.queues.map((queue) => {
              const selected = selectedId === queue.id;
              const paused = queue.status === "PAUSED";
              return (
                <li
                  key={queue.id}
                  className={styles.card}
                  data-selected={selected}
                >
                  <span className={paused ? styles.paused : styles.open}>
                    {paused ? "Paused" : "Open"}
                  </span>
                  <h3>{queue.name}</h3>
                  <p>
                    {paused
                      ? "Serving existing tickets only"
                      : "Accepting new tickets"}
                  </p>
                  <Button
                    aria-label={`Select queue: ${queue.name}`}
                    aria-pressed={selected}
                    variation={selected ? "primary" : undefined}
                    onClick={() => {
                      setJoinConflict(false);
                      setSelectedId(queue.id);
                    }}
                  >
                    {selected ? "Selected" : "Select queue"}
                  </Button>
                </li>
              );
            })}
          </ul>
        ))}
    </>
  );
}

type TicketState =
  | { status: "checking" | "joining" }
  | { status: "ready"; ticket: Ticket | null }
  | { status: "error"; message: string };

function ticketMessage(state: TicketState, queue: Queue, afterConflict: boolean) {
  if (state.status === "error") return state.message;
  if (state.status === "checking") return "Checking your ticket…";
  if (state.status === "joining") return "Joining the queue…";
  if (queue.status === "PAUSED") {
    return "This queue is paused. New tickets are unavailable.";
  }
  if (afterConflict) return "The queue changed. Please try joining again.";
  return "You don’t have a ticket in this queue.";
}

function QueueTicket({
  queue,
  afterConflict,
  onConflict,
}: {
  queue: Queue;
  afterConflict: boolean;
  onConflict: () => void;
}) {
  const [state, setState] = useState<TicketState>({ status: "checking" });
  const pendingJoin = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    getMyTicket(queue.id, signal)
      .then(({ ticket }) => {
        if (!signal.aborted) setState({ status: "ready", ticket });
      })
      .catch((error) => {
        if (signal.aborted) return;
        setState({
          status: "error",
          message: requestMessage(
            error,
            "Couldn’t check your ticket. Refresh to try again.",
          ),
        });
      });
    return () => {
      controller.abort();
      pendingJoin.current?.abort();
    };
  }, [queue.id]);

  const canJoin =
    queue.status === "OPEN" &&
    state.status === "ready" &&
    state.ticket === null;

  async function join() {
    if (!canJoin || pendingJoin.current) return;
    const controller = new AbortController();
    pendingJoin.current = controller;
    setState({ status: "joining" });
    try {
      const { ticket } = await joinQueue(queue.id, controller.signal);
      if (!controller.signal.aborted) setState({ status: "ready", ticket });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiRequestError && error.status === 409) {
        // A pause or a concurrent join may have changed either resource.
        onConflict();
      } else {
        setState({
          status: "error",
          message: requestMessage(
            error,
            "Couldn’t confirm your join. Refresh to check your ticket.",
          ),
        });
      }
    } finally {
      pendingJoin.current = null;
    }
  }

  if (state.status === "ready" && state.ticket) {
    return <TicketCard queueName={queue.name} ticket={state.ticket} />;
  }

  return (
    <div className={styles.ticket}>
      <div>
        <strong>{queue.name}</strong>
        <p role={state.status === "error" ? "alert" : "status"}>
          {ticketMessage(state, queue, afterConflict)}
        </p>
      </div>
      <Button variation="primary" isDisabled={!canJoin} onClick={join}>
        Join queue
      </Button>
    </div>
  );
}
