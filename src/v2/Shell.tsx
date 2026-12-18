import { lazy, useEffect, useState, type ReactNode } from "react";
import { getCurrentUser, fetchAuthSession, signOut } from "aws-amplify/auth";
const Authenticator = lazy(() =>
  import("@aws-amplify/ui-react").then((m) => ({ default: m.Authenticator })),
);
import { employeeRole, type Role } from "../../shared/v2";

type Session = Role | "denied" | "guest" | "error";
const home = (role: Role) =>
  role === "Admin" ? "/work/services" : "/staff/counter";
function Redirect({ to }: { to: string }) {
  useEffect(() => {
    location.replace(to);
  }, [to]);
  return <a href={to}>Continue</a>;
}
export default function Shell({
  workspace,
  guest,
}: {
  workspace: (role: Role, path: string) => ReactNode;
  guest: (id: string) => ReactNode;
}) {
  const [session, set] = useState<Session>();
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const match = /^\/s\/([\w-]{1,100})$/.exec(path);
  useEffect(() => {
    let active = true,
      generation = 0;
    const refresh = (event?: Event) => {
      if (
        event instanceof StorageEvent &&
        event.key?.startsWith("queueflow:guest:")
      )
        return;
      const current = ++generation;
      getCurrentUser()
        .then(() => fetchAuthSession())
        .then(({ tokens }) => {
          if (active && current === generation)
            set(
              tokens
                ? (employeeRole(tokens.idToken?.payload["cognito:groups"]) ??
                    "denied")
                : "guest",
            );
        })
        .catch((e) => {
          if (active && current === generation)
            set(e?.name === "UserUnAuthenticatedException" ? "guest" : "error");
        });
    };
    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      active = false;
      window.removeEventListener("storage", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  const role = session === "Admin" || session === "Staff" ? session : undefined;
  const logout = (
    <button
      onClick={() =>
        void signOut().then(() => location.replace(match ? path : "/"))
      }
    >
      Sign out
    </button>
  );
  function page() {
    if (!session) return <p role="status">Loading…</p>;
    if (session === "error")
      return (
        <p role="alert">
          Couldn’t verify your session. <a href={path}>Retry</a>
        </p>
      );
    if (session === "denied")
      return (
        <section>
          <h1>Employee access required</h1>
          {logout}
        </section>
      );
    if (path === "/")
      return (
        <section className="welcome">
          <h1>Join a queue</h1>
          <p>
            Scan the company’s service QR code to choose a counter and get a
            ticket.
          </p>
          <a href={role ? home(role) : "/login"}>
            {role ? "Return to workspace" : "Employee sign-in"}
          </a>
        </section>
      );
    if (match)
      return role ? (
        <section>
          <h1>You’re signed in for work</h1>
          <p>Sign out to use guest mode.</p>
          <a href={home(role)}>Return to workspace</a> {logout}
        </section>
      ) : (
        guest(match[1])
      );
    if (path === "/login")
      return role ? (
        <Redirect to={home(role)} />
      ) : (
        <Authenticator
          hideSignUp
          loginMechanisms={["email"]}
          formFields={{
            signIn: { username: { label: "Username (work email)" } },
          }}
        >
          {() => <Redirect to="/login?ready" />}
        </Authenticator>
      );
    if (!role) return <Redirect to="/login" />;
    const links =
      role === "Admin"
        ? ["/admin/staff", "/admin/assignments"]
        : ["/staff/counter"];
    const allowed = ["/work/services", "/work/counters", ...links];
    return (
      <>
        <nav aria-label="Workspace">
          {allowed.map((link) => (
            <a
              key={link}
              aria-current={path === link ? "page" : undefined}
              href={link}
            >
              {link === "/staff/counter" ? "My counter" : link.split("/")[2]}
            </a>
          ))}
          {logout}
        </nav>
        {allowed.includes(path) ||
        (role === "Admin" && /^\/admin\/services\/[\w-]+\/qr$/.test(path)) ? (
          workspace(role, path)
        ) : (
          <p role="alert">Page unavailable for this account.</p>
        )}
      </>
    );
  }
  return (
    <main className="flow">
      <header>
        <a href="/">Queue Flow</a>
        {role && <span>{role}</span>}
      </header>
      {page()}
    </main>
  );
}
