import { apiRequest } from "../services/queueService";
import type { CounterSnapshot } from "../../shared/v2";
import { send } from "./client";
import { useLive } from "./useLive";

export default function Desk() {
  const { value, notice, busy, stale, refresh, act } = useLive(
    async (signal) => {
      const { data } = await apiRequest<{ snapshot: CounterSnapshot | null }>(
        "/staff/me/counter",
        { signal },
      );
      if (data?.snapshot === undefined) throw Error();
      return { ...data, receivedAt: Date.now() };
    },
    () => 10000,
  );
  const snapshot = value?.snapshot,
    c = snapshot?.counter,
    t = snapshot?.current;
  const locked = busy || stale;
  function perform(action: string) {
    if (!c || locked) return;
    if (
      action === "no-show" &&
      !confirm(
        "Mark " + t?.displayNumber + " as a no-show and release this counter?",
      )
    )
      return;
    const suffix = t ? "tickets/" + t.ticketId + "/" + action : "next";
    act(() =>
      send("/staff/counters/" + c.counterId + "/" + suffix, "POST", {
        version: t?.version,
      }),
    );
  }
  return (
    <>
      <h1>My counter</h1>
      <button className="quiet" disabled={busy} onClick={refresh}>
        Refresh
      </button>
      {notice && <p role="alert">{notice}</p>}
      {snapshot === null && (
        <p role="status">
          No counter assigned. Ask an administrator for an assignment.
        </p>
      )}
      {c && snapshot && (
        <>
          <h2>
            {snapshot.service.name} · {c.label}
          </h2>
          <p>
            {c.status === "OPEN" && snapshot.service.status === "OPEN"
              ? "Admissions open"
              : "Admissions stopped. Serve existing tickets."}
          </p>
          <article className="panel ticket" role="status" aria-atomic="true">
            <strong>{c.waitingCount} waiting</strong>
            <h2>{t?.displayNumber ?? "Idle"}</h2>
            <p>{t?.status.replace("_", " ")}</p>
          </article>
          <div className="actions">
            {!t ? (
              <button
                disabled={locked || !c.waitingCount}
                onClick={() => perform("next")}
              >
                Call next
              </button>
            ) : t.status === "CALLED" ? (
              <>
                <button disabled={locked} onClick={() => perform("start")}>
                  Start service
                </button>
                <button
                  className="quiet"
                  disabled={locked}
                  onClick={() => perform("recall")}
                >
                  Recall
                </button>
                <button
                  className="quiet"
                  disabled={
                    locked ||
                    !snapshot.noShowAt ||
                    value.receivedAt < Date.parse(snapshot.noShowAt)
                  }
                  onClick={() => perform("no-show")}
                >
                  No-show
                </button>
                {snapshot.noShowAt && (
                  <small>
                    No-show available at{" "}
                    {new Date(snapshot.noShowAt).toLocaleTimeString()}
                  </small>
                )}
              </>
            ) : (
              <button
                disabled={locked || t.status !== "IN_SERVICE"}
                onClick={() => perform("complete")}
              >
                Complete
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
