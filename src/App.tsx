import { lazy, Suspense } from "react";
import Shell from "./v2/Shell";
import Visit from "./v2/Visit";
import "./v2/flow.css";

const Manage = lazy(() => import("./v2/Manage"));
const Desk = lazy(() => import("./v2/Desk"));
const Directory = lazy(() => import("./v2/Directory"));
const Qr = lazy(() => import("./v2/Qr"));

export default function App() {
  return (
    <Suspense fallback={<p role="status">Loading…</p>}>
      <Shell
        guest={(id) => <Visit key={id} id={id} />}
        workspace={(role, path) => {
          if (path === "/staff/counter") return <Desk />;
          if (path === "/admin/staff") return <Directory />;
          if (path.endsWith("/qr")) return <Qr id={path.split("/")[3]} />;
          return <Manage role={role} path={path} />;
        }}
      />
    </Suspense>
  );
}
