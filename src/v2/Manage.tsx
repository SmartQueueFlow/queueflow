import { useState, type FormEvent } from "react";
import type { Service, Counter, Role, StaffProfile } from "../../shared/v2";
import { useChanges, useList, send } from "./client";
export default function Manage({ path, role }: { path: string; role: Role }) {
  const assignments = path === "/admin/assignments",
    services = path === "/work/services";
  const { revision, busy, notice, change, refresh } = useChanges();
  const [filter, search] = useState(""),
    [chosen, select] = useState(
      new URLSearchParams(location.search).get("service"),
    );
  const list = useList<Service>("/work/services", revision);
  const active = list.items.filter((s) => s.status !== "ARCHIVED");
  const sid =
    active.find((s) => s.serviceId === chosen)?.serviceId ??
    active[0]?.serviceId;
  const base = services
    ? "/work/services"
    : "/work/services/" + sid + "/counters";
  const counters = useList<Counter>(
    !services && sid
      ? assignments
        ? "/admin/assignments?serviceId=" + sid
        : base
      : "",
    revision,
  );
  const staff = useList<StaffProfile>(
    assignments ? "/admin/staff" : "",
    revision,
  );
  const rows: (Service | Counter)[] = services
    ? active
    : counters.items.filter((c) => c.status !== "ARCHIVED");
  const error = list.error || counters.error || staff.error;
  const title = services
    ? "Services"
    : assignments
      ? "Assignments"
      : "Counters";
  function editor(row?: Service | Counter) {
    const service = row && "name" in row ? row : undefined;
    const counter = row && "counterId" in row ? row : undefined;
    const key = counter?.counterId ?? service?.serviceId;
    const url = base + (key ? "/" + key : "");
    function submit(e: FormEvent<HTMLFormElement>) {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      const body = services
        ? {
            name: form.get("name"),
            description: form.get("description"),
            defaultServiceSeconds: Number(form.get("minutes")) * 60,
          }
        : { label: form.get("name") };
      void change(() =>
        send(url, row ? "PATCH" : "POST", {
          ...body,
          status: form.get("status"),
          version: row?.version,
        }),
      );
    }
    return (
      <form className="panel" key={key ?? "new"} onSubmit={submit}>
        <h2>
          {row
            ? (service?.name ?? counter?.label)
            : services
              ? "New service"
              : "New counter"}
        </h2>
        {counter && (
          <p>
            {counter.waitingCount} waiting ·{" "}
            {counter.currentTicketId ? "Busy" : "Idle"} ·{" "}
            {counter.suspended
              ? "Staff disabled"
              : counter.assignedStaffSub
                ? "Staffed"
                : "Unstaffed"}
          </p>
        )}
        <label>
          {services ? "Service name" : "Counter label"}
          <input
            name="name"
            required
            maxLength={80}
            defaultValue={service?.name ?? counter?.label}
          />
        </label>
        {services && (
          <>
            <label>
              Description
              <textarea
                name="description"
                maxLength={500}
                defaultValue={service?.description}
              />
            </label>
            <label>
              Default duration (minutes)
              <input
                name="minutes"
                type="number"
                required
                min={1}
                max={1440}
                defaultValue={service ? service.defaultServiceSeconds / 60 : 5}
              />
            </label>
          </>
        )}
        <label>
          Admissions
          <select name="status" defaultValue={row?.status ?? "PAUSED"}>
            <option>OPEN</option>
            <option>PAUSED</option>
            <option>CLOSED</option>
          </select>
        </label>
        <div className="actions">
          <button disabled={busy}>{row ? "Save changes" : "Create"}</button>
          {row && (
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    "Archive " +
                      (service?.name ?? counter?.label) +
                      "? History will be kept.",
                  )
                )
                  void change(() =>
                    send(url, "DELETE", { version: row.version }),
                  );
              }}
            >
              Archive
            </button>
          )}
        </div>
        {service && (
          <div className="actions">
            <a href={"/work/counters?service=" + key}>
              Counters ({service.children})
            </a>
            {role === "Admin" && (
              <a href={"/admin/services/" + key + "/qr"}>Service QR</a>
            )}
          </div>
        )}
      </form>
    );
  }
  function handover(c: Counter) {
    const url = "/admin/counters/" + c.counterId + "/assignment";
    const current = staff.items.find((p) => p.sub === c.assignedStaffSub);
    return (
      <form
        key={c.counterId}
        className="panel"
        onSubmit={(e) => {
          e.preventDefault();
          const sub = new FormData(e.currentTarget).get("staff");
          const person = staff.items.find((p) => p.sub === sub);
          if (
            !confirm(
              "Assign " +
                person?.displayName +
                " to " +
                c.label +
                "? All tickets will stay in place.",
            )
          )
            return;
          void change(() =>
            send(url, "PUT", {
              serviceId: c.serviceId,
              version: c.version,
              staffSub: sub,
              staffVersion: person?.version,
            }),
          );
        }}
      >
        <h2>{c.label}</h2>
        <p>
          {c.status} · {c.waitingCount} waiting ·{" "}
          {c.currentTicketId ? "Busy" : "Idle"}
        </p>
        <p>
          {current
            ? current.displayName + " · " + current.status
            : "Unassigned"}
        </p>
        <label>
          Available employee
          <select name="staff" defaultValue="" required>
            <option value="">Choose employee</option>
            {staff.items
              .filter((p) => p.status === "ACTIVE" && !p.assignedCounterId)
              .map((p) => (
                <option key={p.sub} value={p.sub}>
                  {p.employeeCode} · {p.displayName}
                </option>
              ))}
          </select>
        </label>
        <div className="actions">
          <button disabled={busy}>
            {c.suspended
              ? "Emergency handover"
              : current
                ? "Replace"
                : "Assign"}
          </button>
          {current && (
            <button
              className="quiet"
              disabled={busy}
              type="button"
              onClick={() => {
                if (confirm("Release " + current.displayName + "?"))
                  void change(() =>
                    send(url, "DELETE", {
                      serviceId: c.serviceId,
                      version: c.version,
                    }),
                  );
              }}
            >
              Release
            </button>
          )}
        </div>
      </form>
    );
  }
  return (
    <>
      <h1>{title}</h1>
      <p>
        {assignments
          ? "One counter per employee. Pause and finish the current ticket before handover. Replace staff to preserve a waiting line. Emergency handover keeps the current ticket."
          : "Open a staffed counter and its service to admit guests. Pause to drain tickets. Archive only after clearing tickets, assignments and child counters."}
      </p>
      <div className="toolbar">
        {!services && (
          <label>
            Service
            <select value={sid ?? ""} onChange={(e) => select(e.target.value)}>
              {active.map((s) => (
                <option key={s.serviceId} value={s.serviceId}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Search
          <input
            type="search"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button className="quiet" disabled={busy} onClick={refresh}>
          Refresh
        </button>
      </div>
      <p role="status">
        {error ||
          notice ||
          (!services && !sid ? "Choose or create a service first." : "")}
      </p>
      <div className="grid" key={revision + ":" + sid}>
        {!assignments && (services || sid) && editor()}
        {rows
          .filter((r) =>
            ("name" in r ? r.name : r.label)
              .toLowerCase()
              .includes(filter.toLowerCase()),
          )
          .map((r) =>
            assignments && "counterId" in r ? handover(r) : editor(r),
          )}
      </div>
    </>
  );
}
