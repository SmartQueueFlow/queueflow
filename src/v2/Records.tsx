import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Plus, type LucideIcon } from "lucide-react";
import { Empty, Loading, Refresh } from "../components/Ui";

export function Stats({ items }: { items: [LucideIcon, string, number][] }) {
  return (
    <div className="stats">
      {items.map(([Icon, label, value]) => (
        <div className="panel" key={label}>
          <Icon />
          <div>
            {label}
            <strong>{value}</strong>
          </div>
        </div>
      ))}
    </div>
  );
}
export function Records<T>({
  items,
  columns,
  row,
  id,
  search,
  status,
  options,
  loading,
  refresh,
  busy,
  create,
  children,
  empty = "No records yet.",
}: {
  items: T[];
  columns: string[];
  row: (item: T) => ReactNode[];
  id: (item: T) => string;
  search: (item: T) => string;
  status: (item: T) => string;
  options: string[];
  loading: boolean;
  refresh: () => void;
  busy: boolean;
  create?: [string, () => void];
  children?: ReactNode;
  empty?: string;
}) {
  const [text, setText] = useState(""),
    [filter, setFilter] = useState(""),
    [page, setPage] = useState(0);
  const results = items.filter(
    (r) =>
      (!filter || status(r) === filter) &&
      search(r).toLowerCase().includes(text.trim().toLowerCase()),
  );
  const size = 10,
    last = Math.max(0, Math.ceil(results.length / size) - 1),
    current = Math.min(page, last);
  return (
    <div className="panel records">
      <div className="toolbar">
        {children}
        <label>
          Search
          <input
            type="search"
            placeholder="Search records"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <label>
          Status
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All statuses</option>
            {options.map((o) => (
              <option value={o} key={o}>
                {o[0] + o.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </label>
        <Refresh busy={busy} refresh={refresh} />
        {create && (
          <button onClick={create[1]} disabled={busy}>
            <Plus size={18} />
            {create[0]}
          </button>
        )}
      </div>
      {loading ? (
        <Loading />
      ) : !results.length ? (
        <Empty>
          {items.length ? "No matches. Try another search or status." : empty}
        </Empty>
      ) : (
        <table>
          <thead>
            <tr>
              {columns.map((label) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {results
              .slice(current * size, current * size + size)
              .map((item) => (
                <tr key={id(item)}>
                  {row(item).map((cell, i) => (
                    <td key={columns[i]} data-label={columns[i]}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {last > 0 && (
        <div className="pager">
          <button
            className="iconBtn"
            aria-label="Previous page"
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft />
          </button>
          Page {current + 1} of {last + 1}
          <button
            className="iconBtn"
            aria-label="Next page"
            disabled={current === last}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </div>
  );
}
