import { lazy, useEffect, useState, type ReactNode } from "react";
import { getCurrentUser, fetchAuthSession, signOut } from "aws-amplify/auth";
const Authenticator = lazy(() =>
  import("@aws-amplify/ui-react").then((m) => ({ default: m.Authenticator })),
);
import { employeeRole, type Role } from "../../shared/v2";

import Marketing from "../pages/Marketing";
import { Brand, Loading, Notice } from "../components/Ui";
import Workspace from "./Workspace";
import { ArrowLeft, LogOut } from "lucide-react";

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
    const titles: Record<string, string> = {
      "/login": "Employee login",
      "/work/services": "Services",
      "/work/counters": "Counters",
      "/admin/staff": "Staff management",
      "/admin/assignments": "Assignments",
      "/staff/counter": "My counter",
      "/admin/overview": "Overview",
    };
    document.title =
      path === "/"
        ? "Queue Flow | Virtual Queue Management"
        : (titles[path] ??
            (path.startsWith("/s/")
              ? "Service ticket"
              : path.endsWith("/qr")
                ? "Service QR"
                : "Workspace")) + " | Queue Flow";
  }, [path]);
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
      <LogOut size={17} /> Sign out
    </button>
  );
  function page() {
    if (!session) return <Loading />;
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
        <div className="login">
          <div className="welcome">
            <Brand white />
            <div>
              <div className="welcomeTitle">Welcome to Queue Flow</div>
              <p>
                Manage your counters and keep customers moving through their
                day.
              </p>
            </div>
            <img
              src="/service-center.webp"
              alt="A customer speaking with a service adviser"
            />
          </div>
          <div className="signIn">
            <Brand />
            <h1>Employee login</h1>
            <p>Use your work email to access your workspace.</p>
            <Authenticator
              hideSignUp
              loginMechanisms={["email"]}
              formFields={{
                signIn: { username: { label: "Username (work email)" } },
              }}
            >
              {() => <Redirect to="/login?ready" />}
            </Authenticator>
            <a href="/">
              <ArrowLeft size={17} /> Return to website
            </a>
          </div>
        </div>
      );
    if (!role) return <Redirect to="/login" />;
    const links =
      role === "Admin"
        ? ["/admin/overview", "/admin/staff", "/admin/assignments"]
        : ["/staff/counter"];
    const allowed = ["/work/services", "/work/counters", ...links];
    return (
      <Workspace role={role} path={path} logout={logout}>
        {allowed.includes(path) ||
        (role === "Admin" && /^\/admin\/services\/[\w-]+\/qr$/.test(path)) ? (
          workspace(role, path)
        ) : (
          <Notice>Page unavailable for this account.</Notice>
        )}
      </Workspace>
    );
  }
  if (path === "/")
    return <Marketing dashboard={role ? home(role) : undefined} />;
  if (role && !match && path !== "/login")
    return <div className="flow">{page()}</div>;
  if (path === "/login" && session === "guest")
    return <main className="flow">{page()}</main>;
  return (
    <main className="flow guest">
      {!match || role || session !== "guest" ? (
        <header>
          <Brand />
        </header>
      ) : null}
      {page()}
    </main>
  );
}
