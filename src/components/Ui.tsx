import { useLayoutEffect, useId, useRef, type ReactNode } from "react";
import { Inbox, RefreshCw, X } from "lucide-react";

export function Brand({
  compact = false,
  white = false,
}: {
  compact?: boolean;
  white?: boolean;
}) {
  return (
    <a
      href="/"
      aria-label="Queue Flow home"
      className={"brand" + (white ? " inverse" : "")}
    >
      <img src="/favicon.svg" width="44" height="44" alt="" />
      {!compact && (
        <span>
          Queue <b>Flow</b>
        </span>
      )}
    </a>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="loading">
      {label}
      <i />
      <i />
      <i />
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="empty" role="status">
      <Inbox />
      {children}
    </div>
  );
}
export function Notice({
  children,
  error = true,
}: {
  children: ReactNode;
  error?: boolean;
}) {
  return children ? (
    <p className="notice" role={error ? "alert" : "status"}>
      {children}
    </p>
  ) : null;
}
export function Refresh({
  busy,
  refresh,
}: {
  busy: boolean;
  refresh: () => void;
}) {
  return (
    <button className="quiet" disabled={busy} onClick={refresh}>
      <RefreshCw size={17} />
      Refresh
    </button>
  );
}
export function Badge({ status }: { status: string }) {
  return (
    <span className="badge" data-status={status}>
      {status.replaceAll("_", " ").toLowerCase()}
    </span>
  );
}
export function Modal({
  label,
  close,
  children,
  busy = false,
  drawer = false,
}: {
  label: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
  drawer?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={drawer ? "drawer" : "modal"}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialogHead">
        <h2 id={id}>{label}</h2>
        <button
          className="iconBtn"
          type="button"
          disabled={busy}
          aria-label="Close"
          onClick={close}
        >
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
