import { useEffect, useState } from "react";
import { Button, Flex, Heading, Loader } from "@aws-amplify/ui-react";
import type { Queue } from "../../shared/queue";
import { getQueues } from "../services/queueService";
import styles from "./CustomerHome.module.css";

type QueueList =
  { status: "loading" | "error" } | { status: "ready"; queues: Queue[] };

export default function CustomerHome() {
  const [list, setList] = useState<QueueList>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();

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
      .catch(() => {
        if (!signal.aborted) setList({ status: "error" });
      });
    return () => controller.abort();
  }, [attempt]);

  function refresh() {
    setList({ status: "loading" });
    setAttempt((previous) => previous + 1);
  }

  return (
    <>
      <Flex justifyContent="space-between" alignItems="center" wrap="wrap">
        <Heading level={2} fontSize="1.4rem">
          Service queues
        </Heading>
        <Button
          size="small"
          onClick={refresh}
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
          We couldn’t load the queues. Please try again.
        </p>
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
                    onClick={() => setSelectedId(queue.id)}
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
