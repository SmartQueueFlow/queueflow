import { useState } from "react";
import {
  ArrowRight,
  ClipboardList,
  Store,
  Ticket,
  UsersRound,
} from "lucide-react";
import type { Service, StaffProfile } from "../../shared/v2";
import { Badge, Empty, Loading, Notice, Refresh } from "../components/Ui";
import { useList } from "./client";
import { Stats } from "./Records";

export default function Overview() {
  const [revision, reload] = useState(0);
  const services = useList<Service>("/work/services", revision),
    staff = useList<StaffProfile>("/admin/staff", revision);
  const active = services.items.filter((s) => s.status !== "ARCHIVED"),
    people = staff.items.filter((p) => p.status === "ACTIVE");
  const error = services.error || staff.error;
  return (
    <>
      <div className="row">
        <h1>Overview</h1>
        <Refresh
          busy={services.loading || staff.loading}
          refresh={() => reload(revision + 1)}
        />
      </div>
      <p>Track services, active tickets and staff assignments.</p>
      {error ? (
        <Notice>{error}</Notice>
      ) : services.loading || staff.loading ? (
        <Loading />
      ) : (
        <>
          <Stats
            items={[
              [ClipboardList, "Services", active.length],
              [Store, "Counters", active.reduce((n, s) => n + s.children, 0)],
              [
                Ticket,
                "Live tickets",
                active.reduce((n, s) => n + s.liveTickets, 0),
              ],
              [UsersRound, "Active staff", people.length],
            ]}
          />
          <div className="summary">
            <section className="panel">
              <div className="row">
                <h2>Services</h2>
                <a href="/work/services">
                  Manage <ArrowRight size={16} />
                </a>
              </div>
              {!active.length && <Empty>No services yet.</Empty>}
              {active.slice(0, 5).map((s) => (
                <div className="row" key={s.serviceId}>
                  <a href={"/work/counters?service=" + s.serviceId}>
                    {s.name}
                    <small>
                      {s.children} counters · {s.liveTickets} live tickets
                    </small>
                  </a>
                  <Badge status={s.status} />
                </div>
              ))}
            </section>
            <section className="panel">
              <div className="row">
                <h2>Staff assignments</h2>
                <a href="/admin/assignments">
                  Manage <ArrowRight size={16} />
                </a>
              </div>
              {!people.length && <Empty>No active employees.</Empty>}
              {people.slice(0, 5).map((p) => (
                <div className="row" key={p.sub}>
                  <strong>
                    {p.displayName}
                    <small>
                      {active.find((s) => s.serviceId === p.assignedServiceId)
                        ?.name ?? p.employeeCode}
                    </small>
                  </strong>
                  <Badge
                    status={p.assignedCounterId ? "Assigned" : "Available"}
                  />
                </div>
              ))}
              <a href="/admin/staff">
                Staff management <ArrowRight size={16} />
              </a>
            </section>
          </div>
        </>
      )}
    </>
  );
}
