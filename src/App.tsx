import { lazy, Suspense } from "react";
import { Loading } from "./components/Ui";
import Shell from "./v2/Shell";
import Visit from "./v2/Visit";
import "./v2/flow.css";

const Overview = lazy(() => import("./v2/Overview"));
const Manage = lazy(() => import("./v2/Manage"));
const Desk = lazy(() => import("./v2/Desk"));
const Directory = lazy(() => import("./v2/Directory"));
const Qr = lazy(() => import("./v2/Qr"));

export default function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Shell
        guest={(id) => <Visit key={id} id={id} />}
        workspace={(role, path) => {
          if (path === "/admin/overview") return <Overview />;
          if (path === "/staff/counter") return <Desk />;
          if (path === "/admin/staff") return <Directory />;
          if (path.endsWith("/qr")) return <Qr id={path.split("/")[3]} />;
          return <Manage role={role} path={path} />;
        }}
      />
    </Suspense>
  );
}
