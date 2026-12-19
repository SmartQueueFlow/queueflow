import { useEffect, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ClipboardList,
  LayoutDashboard,
  Menu,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Store,
  UserCircle,
  UsersRound,
  UserRoundCheck,
} from "lucide-react";
import { Brand, Modal } from "../components/Ui";
import type { Role } from "../../shared/v2";

const common = [
  ["/work/services", "Services", ClipboardList],
  ["/work/counters", "Counters", Store],
] as const;
const admin = [
  ["/admin/overview", "Overview", LayoutDashboard],
  ...common,
  ["/admin/staff", "Staff management", UsersRound],
  ["/admin/assignments", "Assignments", UserRoundCheck],
] as const;
const staff = [["/staff/counter", "My counter", Monitor], ...common] as const;
export default function Workspace({
  role,
  path,
  logout,
  children,
}: {
  role: Role;
  path: string;
  logout: ReactNode;
  children: ReactNode;
}) {
  const [compact, collapse] = useState(false);
  const [drawer, toggle] = useState(false);
  useEffect(() => {
    function dismiss(event: Event) {
      const profile = document.querySelector<HTMLDetailsElement>(".profile");
      if (
        profile &&
        (event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !profile.contains(event.target as Node))
      )
        profile.open = false;
    }
    document.addEventListener("click", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("click", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, []);
  const nav = (
    <nav aria-label="Workspace">
      {(role === "Admin" ? admin : staff).map(([url, label, Icon]) => (
        <a
          href={url}
          key={url}
          aria-label={label}
          title={label}
          aria-current={
            path === url || (path.endsWith("/qr") && url === "/work/services")
              ? "page"
              : undefined
          }
        >
          <Icon size={20} />
          <span>{label}</span>
        </a>
      ))}
    </nav>
  );
  return (
    <div className={"workspace" + (compact ? " collapsed" : "")}>
      <aside className="rail">
        <Brand compact={compact} />
        {nav}
        <button
          className="iconBtn"
          aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => collapse(!compact)}
        >
          {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
      </aside>
      <div className="stage">
        <header className="topbar">
          <button
            className="iconBtn"
            onClick={() => toggle(true)}
            aria-expanded={drawer}
            aria-label="Open navigation"
          >
            <Menu />
          </button>
          <Brand />
          <span>Employee workspace</span>
          <details className="profile">
            <summary>
              <UserCircle size={24} />
              {role === "Admin" ? "Administrator" : role}
              <ChevronDown size={16} />
            </summary>
            <div>{logout}</div>
          </details>
        </header>
        {drawer && (
          <Modal drawer label="Workspace" close={() => toggle(false)}>
            {nav}
          </Modal>
        )}
        <main>{children}</main>
      </div>
    </div>
  );
}
