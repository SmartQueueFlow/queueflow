import { useState, type FormEvent } from "react";
import type { StaffProfile } from "../../shared/v2";
import { send, useChanges, useList } from "./client";
export default function Directory() {
  const { busy, change, notice, refresh, revision } = useChanges();
  const { items, error } = useList<StaffProfile>("/admin/staff", revision);
  const [recovery, advice] = useState("");
  const [filter, search] = useState(""),
    [secret, show] = useState("");
  function form(p?: StaffProfile) {
    const path = "/admin/staff" + (p ? "/" + p.sub : "");
    function save(e: FormEvent<HTMLFormElement>) {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const basics = {
        displayName: data.get("displayName"),
        phone: data.get("phone"),
      };
      const body = p
        ? { ...basics, version: p.version }
        : {
            ...basics,
            workEmail: data.get("workEmail"),
            employeeCode: data.get("employeeCode"),
            manual: data.has("manual"),
            temporaryPassword: data.get("password"),
          };
      void change(async () => {
        show("");
        advice("");
        const result = await send<{ temporaryPassword?: string }>(
          path,
          p ? "PATCH" : "POST",
          body,
        );
        if (!p && e.target instanceof HTMLFormElement) e.target.reset();
        show(result.temporaryPassword ?? "");
        if (!p && data.has("manual") && !result.temporaryPassword)
          advice(
            "This invitation was already processed. No password can be shown again. Arrange password recovery before handover.",
          );
      });
    }
    function act(action: string) {
      if (
        !p ||
        !confirm(
          action +
            " for " +
            p.displayName +
            "? " +
            (action === "Disable"
              ? "Access will stop and their counter will pause."
              : action === "Remove"
                ? "The profile will be archived."
                : ""),
        )
      )
        return;
      const reset = action === "Reset password";
      void change(() =>
        send(
          path + (reset ? "/reset-password" : ""),
          reset ? "POST" : action === "Remove" ? "DELETE" : "PATCH",
          {
            version: p.version,
            status:
              action === "Disable"
                ? "DISABLED"
                : action === "Reactivate"
                  ? "ACTIVE"
                  : undefined,
          },
        ),
      );
    }
    const active = p?.status === "ACTIVE";
    return (
      <form className="panel" key={p?.sub ?? "new"} onSubmit={save}>
        <h2>{p ? p.employeeCode + " · " + p.status : "Invite employee"}</h2>
        {p ? (
          <p>
            {p.login} · {p.assignedCounterId ? "Assigned" : "Unassigned"}
          </p>
        ) : (
          <>
            <label>
              Username (work email)
              <input name="workEmail" type="email" maxLength={254} required />
            </label>
            <label>
              Employee code
              <input
                name="employeeCode"
                required
                pattern={"[A-Za-z0-9_\\-]+"}
                maxLength={32}
              />
            </label>
          </>
        )}
        <label>
          Display name
          <input
            name="displayName"
            required
            defaultValue={p?.displayName}
            maxLength={80}
          />
        </label>
        <label>
          Phone (optional)
          <input
            name="phone"
            type="tel"
            maxLength={30}
            defaultValue={p?.phone}
          />
        </label>
        {!p && (
          <>
            <label>
              Temporary password (optional)
              <input
                autoComplete="new-password"
                type="password"
                name="password"
                minLength={12}
                placeholder="Generate automatically"
              />
            </label>
            <label>
              <input style={{ width: "auto" }} name="manual" type="checkbox" />{" "}
              Manual handover · show once instead of emailing
            </label>
          </>
        )}
        <div className="actions">
          <button disabled={busy}>
            {p ? "Save changes" : "Create staff login"}
          </button>
          {p &&
            (active
              ? ["Reset password", "Disable", "Remove"]
              : ["Reactivate", "Retry disable", "Remove"]
            ).map((label) => (
              <button
                key={label}
                disabled={busy}
                className="quiet"
                type="button"
                onClick={() =>
                  act(label === "Retry disable" ? "Disable" : label)
                }
              >
                {label}
              </button>
            ))}
        </div>
      </form>
    );
  }
  return (
    <>
      <h1>Staff</h1>
      <p>
        Use a verified work address. Employees must change the temporary
        password at first sign-in. Release assignments before removal. If an
        invitation fails, retry with the same email, code and delivery option.
      </p>
      <div className="toolbar">
        <label>
          Find staff
          <input
            type="search"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <button onClick={refresh}>Refresh</button>
      </div>
      <p role="status">{error || notice}</p>
      {recovery && <p role="alert">{recovery}</p>}
      {secret && (
        <section className="panel">
          <h2>Temporary password</h2>
          <p>Share privately now. This cannot be retrieved again.</p>
          <code>{secret}</code>
          <button onClick={() => show("")}>Dismiss</button>
        </section>
      )}
      <div className="grid" key={revision}>
        {form()}
        {items
          .filter(
            (p) =>
              p.status !== "ARCHIVED" &&
              [p.displayName, p.workEmail, p.employeeCode]
                .join(" ")
                .toLowerCase()
                .includes(filter.toLowerCase()),
          )
          .map(form)}
      </div>
    </>
  );
}
