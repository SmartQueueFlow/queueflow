import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Flex, Heading, Loader, TextField } from "@aws-amplify/ui-react";
import type { Queue, QueueResponse, QueueStatus } from "../../shared/queue";
import StaffCounter, { type CounterAction } from "../components/StaffCounter";
import { ApiRequestError, apiRequest, getQueues } from "../services/queueService";
import styles from "./StaffHome.module.css";

type Mutation =
  { type: "create"; name: string } | { type: "update"; id: string; status: QueueStatus };
type Action = { type: "load" } | Mutation;

async function saveQueue(action: Mutation, signal: AbortSignal) {
  const creating = action.type === "create";
  const { data } = await apiRequest<QueueResponse>(
    creating ? "/queues" : `/queues/${encodeURIComponent(action.id)}`,
    {
      method: creating ? "POST" : "PATCH",
      body: creating ? { name: action.name } : { status: action.status },
      signal,
    },
  );
  const queue = data?.queue;
  if (
    typeof queue?.id !== "string" ||
    !queue.id.trim() ||
    typeof queue.name !== "string" ||
    !queue.name.trim() ||
    queue.status !== (creating ? "OPEN" : action.status) ||
    (!creating && queue.id !== action.id)
  ) {
    throw new Error("Invalid queue response");
  }
  return queue;
}

export default function StaffHome() {
  const [queues, setQueues] = useState<Queue[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const [name, setName] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [pending, setPending] = useState<Action["type"] | null>("load");
  const [counterAction, setCounterAction] = useState<CounterAction | null>(null);
  const [failure, setFailure] = useState<Action["type"] | "forbidden" | "expired">();
  const active = useRef<AbortController | null>(null);
  const selectedRow = useRef<HTMLButtonElement>(null);
  const selected = queues.find((queue) => queue.id === selectedId);
  const paused = selected?.status === "PAUSED";
  const busy = pending !== null || counterAction !== null;
  const trimmed = name.trim();
  const length = [...trimmed].length;

  function run(action: Action) {
    if (active.current) return;
    setPending(action.type);
    setFailure(undefined);
    void request(action);
  }

  async function request(action: Action) {
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    try {
      if (action.type === "load") {
        const result = await getQueues(signal);
        if (signal.aborted) return;
        setQueues(result.queues);
        setSelectedId((id) =>
          result.queues.some((queue) => queue.id === id) ? id : result.queues[0]?.id,
        );
      } else {
        const saved = await saveQueue(action, signal);
        if (signal.aborted) return;
        if (action.type === "create") {
          setQueues((current) => [...current, saved]);
          setSelectedId(saved.id);
          setName("");
        } else {
          setQueues((current) => current.map((q) => (q.id === saved.id ? saved : q)));
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      const status = error instanceof ApiRequestError ? error.status : undefined;
      setFailure(status === 403 ? "forbidden" : status === 401 ? "expired" : action.type);
    } finally {
      if (!signal.aborted) {
        active.current = null;
        setPending(null);
      }
    }
  }

  useEffect(() => {
    void request({ type: "load" });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [queues, selectedId]);

  function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!trimmed || length > 80) {
      setInvalid(true);
      return;
    }
    run({ type: "create", name: trimmed });
  }

  const denied = failure === "forbidden" || failure === "expired";
  return (
    <>
      <Flex justifyContent="space-between" alignItems="center" wrap="wrap">
        <Heading level={2} fontSize="1.4rem">
          Staff home
        </Heading>
        {!denied && (
          <Button size="small" isDisabled={busy} onClick={() => run({ type: "load" })}>
            {failure === "load" ? "Retry" : "Refresh"}
          </Button>
        )}
      </Flex>
      {denied ? (
        <p role="alert" className={styles.error}>
          {failure === "forbidden"
            ? "Staff access is required to manage queues. Sign in with an approved Staff account."
            : "Your session has expired. Sign out and sign in again."}
        </p>
      ) : pending === "load" ? (
        <p role="status">
          <Loader aria-hidden="true" /> Loading queues…
        </p>
      ) : failure === "load" ? (
        <p role="alert" className={styles.error}>
          Couldn’t load the queues. Please try again.
        </p>
      ) : (
        <div className={styles.layout}>
          <section className={styles.list}>
            <h3>
              Queues <span>{queues.length}</span>
            </h3>
            {queues.length === 0 && (
              <p role="status">No queues yet. Create one to get started.</p>
            )}
            <ul aria-label="Queues">
              {queues.map((queue) => (
                <li key={queue.id}>
                  <button
                    ref={selectedId === queue.id ? selectedRow : null}
                    type="button"
                    aria-label={`Select queue: ${queue.name}`}
                    aria-description={queue.status === "OPEN" ? "Open" : "Paused"}
                    aria-pressed={selectedId === queue.id}
                    disabled={busy}
                    onClick={() => {
                      if (failure === "update") setFailure(undefined);
                      setSelectedId(queue.id);
                    }}
                  >
                    <span>{queue.name}</span>
                    <span className={queue.status === "OPEN" ? styles.open : styles.paused}>
                      {queue.status === "OPEN" ? "Open" : "Paused"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <div className={styles.controls}>
            {selected && (
              <section className={styles.admissions} aria-label="Admissions">
                <h3>{selected.name}</h3>
                <StaffCounter
                  key={selected.id}
                  queueId={selected.id}
                  disabled={pending !== null}
                  action={counterAction}
                  onAction={setCounterAction}
                  onDenied={setFailure}
                />
                <p role="status">
                  {paused
                    ? "Admissions paused. Existing tickets can still be served."
                    : "Admissions open. Customers can join this queue."}
                </p>
                {failure === "update" && (
                  <p role="alert" className={styles.error}>
                    Couldn’t update admissions. Please try again.
                  </p>
                )}
                <Button
                  isDisabled={busy}
                  isLoading={pending === "update"}
                  loadingText={paused ? "Reopening…" : "Pausing…"}
                  onClick={() =>
                    run({
                      type: "update",
                      id: selected.id,
                      status: paused ? "OPEN" : "PAUSED",
                    })
                  }
                >
                  {failure === "update" ? "Retry" : paused ? "Reopen queue" : "Pause queue"}
                </Button>
              </section>
            )}
            <form className={styles.form} onSubmit={create}>
              <h3>New queue</h3>
              <TextField
                label="Queue name"
                value={name}
                isDisabled={busy}
                hasError={invalid}
                descriptiveText={`${length} of 80 characters`}
                onChange={(event) => {
                  setName(event.target.value);
                  setInvalid(false);
                  if (failure === "create") setFailure(undefined);
                }}
              />
              {invalid && (
                <p role="alert" className={styles.error}>
                  Enter a queue name of 1–80 characters.
                </p>
              )}
              {failure === "create" && (
                <p role="alert" className={styles.error}>
                  Couldn’t confirm creation. Refresh to check for the queue before retrying.
                </p>
              )}
              <Button
                type="submit"
                variation="primary"
                isDisabled={busy}
                isLoading={pending === "create"}
                loadingText="Creating…"
              >
                {failure === "create" ? "Retry" : "Create queue"}
              </Button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
