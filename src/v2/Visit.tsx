import { useRef } from "react";
import {
  live,
  type GuestTicket,
  type WaitEstimate,
  type CounterSummary,
  type PublicService,
} from "../../shared/v2";
import { guestRequest, loadOverview } from "./guest";
import { useLive } from "./useLive";

function eta(e?: WaitEstimate) {
  if (e?.waitSeconds == null) return "Estimate unavailable";
  if (!e.waitSeconds) return "You’re next";
  return (
    "About " +
    Math.ceil(e.waitSeconds / 60) +
    " min" +
    (e.uncertain ? " · uncertain" : "")
  );
}
export default function Visit({ id }: { id: string }) {
  const lastOverview = useRef(0);
  const cached = useRef<PublicService>(undefined);
  const { value, busy, stale, notice, refresh, act } = useLive(
    async (signal, full) => {
      const service =
        full || !cached.current || Date.now() - lastOverview.current >= 60000
          ? await loadOverview(id, signal)
          : cached.current;
      const { ticket } = await guestRequest<{ ticket: GuestTicket | null }>(
        id,
        "/tickets/me",
        signal,
      );
      if (!signal.aborted && service !== cached.current) {
        cached.current = service;
        lastOverview.current = Date.now();
      }
      return { service, ticket };
    },
    ({ ticket }) => {
      if (!ticket || !live(ticket.status)) return 0;
      const ahead = ticket.estimate?.peopleAhead ?? 0;
      return ahead === 0 ? 5000 : ahead <= 3 ? 10000 : 30000;
    },
  );
  const t = value?.ticket,
    service = value?.service;
  const active = t && live(t.status),
    waiting = t?.status === "WAITING";
  function submit(c?: CounterSummary) {
    const moving = active && c;
    const prompt = moving
      ? "Move to " +
        c.label +
        "? You will join the end of its queue and lose your current position.\nCurrent wait — " +
        eta(t.estimate) +
        "\nNew wait — " +
        eta(c.estimate)
      : c
        ? "Join " + c.label + " at the end of its queue?"
        : "Cancel your ticket and give up your place?";
    if (!confirm(prompt)) return;
    const suffix = active ? "/" + t.ticketId + (c ? "/switch" : "/cancel") : "";
    act((signal) =>
      guestRequest(
        id,
        "/tickets" + suffix,
        signal,
        active
          ? {
              sourceCounterId: t.counterId,
              version: t.version,
              targetCounterId: c?.counterId,
            }
          : { counterId: c?.counterId },
      ),
    );
  }
  return (
    <>
      <div className="toolbar">
        <strong>{service?.company}</strong>
        <button className="quiet" disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      {notice && <p role="alert">{notice}</p>}
      {!service ? (
        <p role="status">
          {notice
            ? "Check your link and browser storage, then refresh."
            : "Loading service…"}
        </p>
      ) : (
        <>
          <h1>{service.name}</h1>
          <p>{service.description}</p>
          <div role="status" aria-atomic="true">
            {t && (
              <article className="panel ticket">
                <strong>
                  {active ? "Your ticket" : "Last ticket"} · {t.label}
                </strong>
                <h2>{t.displayNumber}</h2>
                <strong>{t.status.replace("_", " ")}</strong>
                {waiting && (
                  <>
                    <p>
                      {t.estimate?.peopleAhead} people ahead · {eta(t.estimate)}
                      <br />
                      {t.estimate?.basis}
                    </p>
                    <button
                      disabled={busy || stale}
                      className="quiet"
                      onClick={() => submit()}
                    >
                      Cancel ticket
                    </button>
                  </>
                )}
                {t.status === "CALLED" && <strong>Go to {t.label} now</strong>}
                {active && !waiting && (
                  <p>
                    Switching and cancellation are available only while waiting.
                  </p>
                )}
                {!active && <p>Your visit has ended. You can join again.</p>}
                <small>
                  Last updated{" "}
                  {new Date(
                    t.estimate?.estimatedAt ?? t.updatedAt,
                  ).toLocaleTimeString()}
                </small>
              </article>
            )}
          </div>
          <h2>
            {active ? "Other counters and your line" : "Choose a counter"}
          </h2>
          <p>
            One active ticket per service in this browser. Clearing browser data
            loses recovery. You can join another service independently.
          </p>
          {!service.counters.length && <p>No counters available.</p>}
          <div className="grid">
            {service.counters.map((c) => {
              const current = active && t.counterId === c.counterId;
              return (
                <article className="panel" key={c.counterId}>
                  <h2>{c.label}</h2>
                  <strong>{c.unavailable ?? "Open"}</strong>
                  <p>
                    {c.waitingCount} waiting · {eta(c.estimate)}
                  </p>
                  <button
                    disabled={
                      !!(
                        busy ||
                        stale ||
                        current ||
                        c.unavailable ||
                        (active && !waiting)
                      )
                    }
                    onClick={() => submit(c)}
                  >
                    {current
                      ? "Your counter"
                      : active
                        ? "Switch to " + c.label
                        : "Join " + c.label}
                  </button>
                </article>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
