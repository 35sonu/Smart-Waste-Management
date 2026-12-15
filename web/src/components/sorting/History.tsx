import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { History as HistoryIcon } from "lucide-react";
import { useState } from "react";
import { api, assetUrl } from "../../lib/api";
import { CATEGORIES, CATEGORY_LABEL, GROUP_LABEL, pct, type Category, type Group, type Scan } from "../../lib/waste";
import { Alert, Button, Card, Spinner } from "../ui";
import { GroupBadge } from "./Result";

interface ListResponse {
  scans: Scan[];
  total: number;
  pointsInView: number;
  page: number;
  pageSize: number;
}

const inputClass =
  "rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950";

/** The user's past scans with filters (category, group, date range) and pagination. */
export function History() {
  const [category, setCategory] = useState<Category | "">("");
  const [group, setGroup] = useState<Group | "">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const params = new URLSearchParams({ page: String(page), pageSize: "12" });
  if (category) params.set("category", category);
  if (group) params.set("group", group);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const list = useQuery({
    queryKey: ["scans", params.toString()],
    queryFn: () => api<ListResponse>(`/api/scans?${params}`),
    placeholderData: keepPreviousData,
  });
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <section className="space-y-4" aria-labelledby="history-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="history-title" className="flex items-center gap-2 text-xl font-bold">
            <HistoryIcon className="h-5 w-5" /> Your scans
          </h2>
          {list.data && (
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {list.data.total} scan{list.data.total === 1 ? "" : "s"} · {list.data.pointsInView} points earned
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Filter by category"
            className={inputClass}
            value={category}
            onChange={(e) => reset(() => setCategory(e.target.value as Category | ""))}
          >
            <option value="">All categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by group"
            className={inputClass}
            value={group}
            onChange={(e) => reset(() => setGroup(e.target.value as Group | ""))}
          >
            <option value="">All groups</option>
            {(Object.keys(GROUP_LABEL) as Group[]).map((g) => (
              <option key={g} value={g}>
                {GROUP_LABEL[g]}
              </option>
            ))}
          </select>
          <input
            type="date"
            aria-label="From date"
            className={inputClass}
            value={from}
            onChange={(e) => reset(() => setFrom(e.target.value))}
          />
          <input
            type="date"
            aria-label="To date"
            className={inputClass}
            value={to}
            onChange={(e) => reset(() => setTo(e.target.value))}
          />
        </div>
      </div>

      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : list.data.scans.length === 0 ? (
        <Alert tone="info">
          {params.size > 2 ? "No scans match these filters." : "No scans yet. Scan your first item above."}
        </Alert>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.data.scans.map((s) => (
            <li key={s.id}>
              <Card className="flex gap-3 p-3">
                {s.thumbnailUrl ? (
                  <img
                    src={assetUrl(s.thumbnailUrl)}
                    alt=""
                    loading="lazy"
                    className="h-20 w-20 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="grid h-20 w-20 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs text-slate-400 dark:bg-slate-800">
                    no photo
                  </div>
                )}
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold">
                    {CATEGORY_LABEL[s.finalCategory]}
                    {s.correctedCategory && s.correctedCategory !== s.category && (
                      <span className="ml-1.5 text-xs font-normal text-slate-600 dark:text-slate-400">(corrected)</span>
                    )}
                  </p>
                  <GroupBadge category={s.finalCategory} />
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {new Date(s.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} ·{" "}
                    {pct(s.confidence)}
                    {s.pointsAwarded > 0 && ` · +${s.pointsAwarded} pts`}
                  </p>
                  {s.isSeed && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                      sample data
                    </span>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {pages}
          </span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </section>
  );
}
