import { Badge, Modal, Notice } from "../components/Ui";
import { Records, Stats } from "./Records";
import {
  ClipboardList,
  Store,
  Ticket,
  UsersRound,
  UserCheck,
  CircleCheck,
  QrCode,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Service, Counter, Role, StaffProfile } from "../../shared/v2";
import { useChanges, useList, send } from "./client";
export default function Manage({ path, role }: { path: string; role: Role }) {
  const assignments = path === "/admin/assignments",
    services = path === "/work/services";
  const [editing, edit] = useState<Service | Counter | "new">();
  const { revision, busy, notice, change, refresh, clear } = useChanges(() =>
    edit(undefined),
  );
  const [chosen, select] = useState(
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
      <form key={key ?? "new"} onSubmit={submit}>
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
              className="quiet danger"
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
      </form>
    );
  }
  function handover(c: Counter) {
    const url = "/admin/counters/" + c.counterId + "/assignment";
    const current = staff.items.find((p) => p.sub === c.assignedStaffSub);
    return (
      <form
        key={c.counterId}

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
      <Notice>{error}</Notice>
      {!editing && <Notice error={notice !== "Saved."}>{notice}</Notice>}
      {!error &&
        !list.loading &&
        !counters.loading &&
        (services ? (
          <Stats
            items={[
              [ClipboardList, "Services", active.length],
              [Store, "Counters", active.reduce((n, s) => n + s.children, 0)],
              [
                Ticket,
                "Live tickets",
                active.reduce((n, s) => n + s.liveTickets, 0),
              ],
            ]}
          />
        ) : (
          <Stats
            items={[
              [Store, "Counters", rows.length],
              [
                CircleCheck,
                "Open",
                rows.filter((c) => c.status === "OPEN").length,
              ],
              [
                UserCheck,
                "Staffed",
                rows.filter(
                  (c) => "counterId" in c && c.assignedStaffSub && !c.suspended,
                ).length,
              ],
              [
                UsersRound,
                "Waiting",
                counters.items.reduce((n, c) => n + c.waitingCount, 0),
              ],
            ]}
          />
        ))}
      <Records<Service | Counter>
        key={services ? "services" : sid}
        items={rows}
        loading={list.loading || counters.loading || staff.loading}
        refresh={refresh}
        busy={busy}
        empty={
          error
            ? "Refresh to retry."
            : !services && !sid
              ? "Create a service first."
              : services
                ? "Create your first service."
                : "No counters for this service."
        }
        create={
          !assignments && (services || sid)
            ? [
                services ? "New service" : "New counter",
                () => {
                  clear();
                  edit("new");
                },
              ]
            : undefined
        }
        search={(r) =>
          "name" in r
            ? r.name + " " + r.description
            : r.label +
              " " +
              (staff.items.find((p) => p.sub === r.assignedStaffSub)
                ?.displayName ?? "")
        }
        status={(r) => r.status}
        options={["OPEN", "PAUSED", "CLOSED"]}
        columns={
          services
            ? ["Service", "Admissions", "Live tickets", "Actions"]
            : ["Counter", "Admissions", "Waiting", "Staff", "Actions"]
        }
        id={(r) => ("name" in r ? r.serviceId : r.counterId)}
        row={(r) => {
          const button = (
            <button
              className="quiet"
              disabled={busy || !!error}
              onClick={() => {
                clear();
                edit(r);
              }}
            >
              {assignments ? "Manage" : "Edit"}
            </button>
          );
          if ("name" in r)
            return [
              <strong key="name">
                {r.name}
                <small>{r.defaultServiceSeconds / 60} min default</small>
              </strong>,
              <Badge key="status" status={r.status} />,
              r.liveTickets,
              <div key="actions" className="actions">
                <a href={"/work/counters?service=" + r.serviceId}>
                  Counters ({r.children})
                </a>
                {role === "Admin" && (
                  <a href={"/admin/services/" + r.serviceId + "/qr"}>
                    <QrCode size={16} /> Service QR
                  </a>
                )}
                {button}
              </div>,
            ];
          const person = staff.items.find((p) => p.sub === r.assignedStaffSub);
          return [
            <strong key="name">
              {r.label}
              <small>{r.currentTicketId ? "Busy" : "Idle"}</small>
            </strong>,
            <Badge key="status" status={r.status} />,
            r.waitingCount,
            <span key="staff">
              {person?.displayName ??
                (r.assignedStaffSub ? "Assigned" : "Unassigned")}
              {r.suspended && <small>Staff disabled</small>}
            </span>,
            button,
          ];
        }}
      >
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
      </Records>
      {editing && (
        <Modal
          busy={busy}
          close={() => edit(undefined)}
          label={
            editing === "new"
              ? services
                ? "New service"
                : "New counter"
              : "name" in editing
                ? editing.name
                : editing.label
          }
        >
          <Notice>{notice}</Notice>
          {editing === "new"
            ? editor()
            : assignments && "counterId" in editing
              ? handover(editing)
              : editor(editing)}
        </Modal>
      )}
    </>
  );
}
