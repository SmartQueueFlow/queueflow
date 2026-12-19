import { Badge, Loading, Empty, Notice, Refresh } from "../components/Ui";
import {
  UsersRound,
  Pause,
  Play,
  Ticket,
  Megaphone,
  CircleCheck,
  UserRoundX,
} from "lucide-react";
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
  function toggleAdmissions() {
    if (!c || locked) return;
    act(() =>
      send(
        "/work/services/" + c.serviceId + "/counters/" + c.counterId,
        "PATCH",
        {
          status: c.status === "OPEN" ? "PAUSED" : "OPEN",
          version: c.version,
        },
      ),
    );
  }
  const open = c?.status === "OPEN";
  return (
    <>
      <div className="row">
        <h1>My counter</h1>
        <Refresh busy={busy} refresh={refresh} />
      </div>
      <Notice>{notice}</Notice>
      {!value && !notice && <Loading />}
      {snapshot === null && (
        <Empty>
          No counter assigned. Ask an administrator for an assignment.
        </Empty>
      )}
      {c && snapshot && (
        <>
          <section className="panel row assignment">
            <div>
              <small>Assigned service</small>
              <h2>
                {snapshot.service.name} · {c.label}
              </h2>
            </div>
            <div className="actions">
              <Badge status={c.status} />
              {(open || c.status === "PAUSED") && (
                <button
                  className="quiet"
                  disabled={locked}
                  onClick={toggleAdmissions}
                >
                  {open ? <Pause size={17} /> : <Play size={17} />}
                  {open ? "Pause" : "Resume"} counter
                </button>
              )}
            </div>
            {(!open || snapshot.service.status !== "OPEN") && (
              <p>
                Admissions stopped. Serve existing tickets. Service is{" "}
                {snapshot.service.status.toLowerCase()}.
              </p>
            )}
          </section>
          <div className="desk">
            <section className="panel">
              <article className="ticketTop" role="status" aria-atomic="true">
                <strong>
                  <Ticket size={19} />
                  Current ticket
                </strong>
                <h2>{t?.displayNumber ?? "Idle"}</h2>
                {t ? (
                  <Badge status={t.status} />
                ) : (
                  <span>
                    {c.waitingCount
                      ? "Ready to call the next customer"
                      : "Waiting for customers"}
                  </span>
                )}
              </article>
              <div className="actions">
                {!t ? (
                  <button
                    disabled={locked || !c.waitingCount}
                    onClick={() => perform("next")}
                  >
                    <Megaphone size={18} /> Call next
                  </button>
                ) : t.status === "CALLED" ? (
                  <>
                    <button disabled={locked} onClick={() => perform("start")}>
                      <Play size={18} /> Start service
                    </button>
                    <button
                      className="quiet"
                      disabled={locked}
                      onClick={() => perform("recall")}
                    >
                      <Megaphone size={18} /> Recall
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
                      <UserRoundX size={18} /> No-show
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
                    <CircleCheck size={18} /> Complete service
                  </button>
                )}
              </div>
            </section>
            <aside className="panel">
              <UsersRound />
              <h2>Customers waiting</h2>
              <strong>{c.waitingCount}</strong>
              {snapshot.waitedSeconds != null && (
                <div>
                  Current customer waited
                  <b>
                    {Math.floor(snapshot.waitedSeconds / 60)} min{" "}
                    {snapshot.waitedSeconds % 60} sec
                  </b>
                </div>
              )}
              {t && (
                <small>
                  Ticket updated {new Date(t.updatedAt).toLocaleTimeString()}
                </small>
              )}
            </aside>
          </div>
        </>
      )}
    </>
  );
}
