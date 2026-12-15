import { useQuery } from "@tanstack/react-query";
import { Medal } from "lucide-react";
import { useState } from "react";
import { Alert, Card, Select, Spinner } from "../components/ui";
import { api } from "../lib/api";
import type { Area } from "../lib/types";

interface Board {
  period: string;
  entries: { rank: number; name: string; area: string | null; level: string | null; points: number; isYou: boolean }[];
  you: { rank: number; points: number } | null;
  participants: number;
}

const PERIODS = [
  { id: "weekly", label: "This week" },
  { id: "monthly", label: "This month" },
  { id: "all", label: "All time" },
] as const;

export default function Leaderboard() {
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("weekly");
  const [areaId, setAreaId] = useState("");
  const areas = useQuery({
    queryKey: ["areas"],
    queryFn: () => api<{ areas: Area[] }>("/api/areas").then((r) => r.areas),
  });
  const q = useQuery({
    queryKey: ["leaderboard", period, areaId],
    queryFn: () => api<Board>(`/api/rewards/leaderboard?period=${period}${areaId ? `&areaId=${areaId}` : ""}`),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Leaderboard</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Households ranked by points earned in the period. Spending points doesn't lower your rank. Only first names
          and initials are shown.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex rounded-xl border border-slate-200 p-1 dark:border-slate-800" role="tablist">
          {PERIODS.map((p) => (
            <button
              key={p.id}
              role="tab"
              aria-selected={period === p.id}
              onClick={() => setPeriod(p.id)}
              className={`rounded-lg px-3 py-1.5 text-sm ${period === p.id ? "bg-eco-700 text-white" : "text-slate-600 dark:text-slate-300"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="w-48">
          <Select label="Area" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
            <option value="">All of Delhi</option>
            {areas.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {q.isLoading && <Spinner />}
      {q.error && <Alert>{q.error.message}</Alert>}
      {q.data && (
        <Card>
          <p className="mb-3 text-sm">
            {q.data.you ? (
              <>
                You're <strong>#{q.data.you.rank}</strong> of {q.data.participants} with {q.data.you.points} points.
              </>
            ) : (
              "You haven't earned points in this period yet."
            )}
          </p>
          {q.data.entries.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">Nobody has earned points in this period yet.</p>
          ) : (
            <ol className="divide-y divide-slate-100 dark:divide-slate-800">
              {q.data.entries.map((e) => (
                <li
                  key={`${e.rank}-${e.name}`}
                  className={`flex items-center gap-3 py-2 ${e.isYou ? "font-semibold text-eco-700 dark:text-eco-500" : ""}`}
                >
                  <span className="w-8 text-right tabular-nums">
                    {e.rank <= 3 ? (
                      <Medal className="ml-auto h-4 w-4 text-amber-500" aria-label={`#${e.rank}`} />
                    ) : (
                      `#${e.rank}`
                    )}
                  </span>
                  <span className="flex-1">
                    {e.name}
                    {e.isYou && " (you)"}
                    <span className="block text-xs font-normal text-slate-600 dark:text-slate-400">
                      {[e.area, e.level].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="tabular-nums">{e.points} pts</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}
    </div>
  );
}
