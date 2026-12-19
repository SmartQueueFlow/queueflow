import {
  ArrowLeftRight,
  BellRing,
  CheckCircle2,
  Clock3,
  CircleX,
  Handshake,
  Store,
  Ticket,
  UserRoundX,
  UsersRound,
} from "lucide-react";
import {
  Brand,
  Badge,
  Loading,
  Notice,
  Refresh,
  Empty,
} from "../components/Ui";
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
const icons = {
  WAITING: Clock3,
  CALLED: BellRing,
  IN_SERVICE: Handshake,
  COMPLETED: CheckCircle2,
  CANCELLED: CircleX,
  NO_SHOW: UserRoundX,
};
function DigitalTicket({
  ticket: t,
  service,
  locked,
  cancel,
  canSwitch,
}: {
  ticket: GuestTicket;
  service: PublicService;
  locked: boolean;
  cancel: () => void;
  canSwitch: boolean;
}) {
  const Icon = icons[t.status];
  const updated = t.estimate?.estimatedAt || t.updatedAt;
  return (
    <article className="panel pass" data-state={t.status}>
      <div className="ticketTop">
        <strong>
          <Ticket size={20} />
          {live(t.status) ? "Your ticket" : "Last ticket"} · {t.label}
        </strong>
        <h2>{t.displayNumber}</h2>
        <span>
          {service.company} · {service.name}
        </span>
      </div>
      <div className="passBody">
        <div className="ticketStatus">
          <Icon size={20} />
          <strong>{t.status.replace("_", " ")}</strong>
        </div>
        {t.status === "WAITING" && (
          <>
            <div className="estimate">
              <div>
                People ahead<b>{t.estimate?.peopleAhead ?? "—"}</b>
              </div>
              <div>
                Estimated wait<b>{eta(t.estimate)}</b>
              </div>
            </div>
            <small>{t.estimate?.basis}</small>
            <div className="actions">
              {canSwitch && (
                <button
                  disabled={locked}
                  onClick={() => document.getElementById("counters")?.focus()}
                >
                  <ArrowLeftRight size={17} />
                  Switch counter
                </button>
              )}
              <button
                disabled={locked}
                className="quiet cancel"
                onClick={cancel}
              >
                Cancel ticket
              </button>
            </div>
          </>
        )}
        {t.status === "CALLED" && <h3>Go to {t.label} now</h3>}
        {t.status === "IN_SERVICE" && <p>You’re being served at {t.label}.</p>}
        {live(t.status) && t.status !== "WAITING" && (
          <p>Switching and cancellation are available only while waiting.</p>
        )}
        {!live(t.status) && <p>Your visit has ended. You can join again.</p>}
        {updated && (
          <small>Last updated {new Date(updated).toLocaleTimeString()}</small>
        )}
      </div>
    </article>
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
      <header>
        <Brand />
        <strong>{service?.company}</strong>
        <Refresh busy={busy} refresh={refresh} />
      </header>
      <Notice>{notice}</Notice>
      {!service ? (
        notice ? (
          <p>Check your link and browser storage, then refresh.</p>
        ) : (
          <Loading label="Loading service…" />
        )
      ) : (
        <>
          <div className="visitTitle">
            <h1>{service.name}</h1>
            <p>{service.description}</p>
          </div>
          <div role="status" aria-atomic="true">
            {t && (
              <DigitalTicket
                ticket={t}
                service={service}
                locked={busy || stale}
                cancel={() => submit()}
                canSwitch={service.counters.some(
                  (c) => !c.unavailable && c.counterId !== t.counterId,
                )}
              />
            )}
          </div>
          <h2 tabIndex={-1} id="counters">
            {active ? "Your line and other counters" : "Choose a counter"}
          </h2>
          <p>
            One active ticket per service in this browser. Clearing browser data
            loses recovery. You can join another service independently.
          </p>
          {!service.counters.length && <Empty>No counters available.</Empty>}
          <div className="counterGrid">
            {service.counters.map((c) => {
              const current = active && t.counterId === c.counterId;
              return (
                <article className="panel" key={c.counterId}>
                  <div className="row">
                    <h3>
                      <Store size={20} />
                      {c.label}
                    </h3>
                    <Badge status={c.unavailable ?? "OPEN"} />
                  </div>
                  <p>
                    <UsersRound size={19} />
                    {c.waitingCount} waiting
                  </p>
                  <p>
                    <Clock3 size={19} />
                    {eta(c.estimate)}
                  </p>
                  <button
                    aria-label={
                      current
                        ? "Your counter"
                        : (active ? "Switch to " : "Join queue at ") + c.label
                    }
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
                        : "Join queue"}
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
