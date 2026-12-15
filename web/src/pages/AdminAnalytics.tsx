import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Download, Info, OctagonAlert } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Link } from "react-router";
import { DensityLegend } from "../components/analytics/DensityMap";
import { ChartCard, fmt, HBars, Lines, shortDate, StackedBars, StatTile, type Series } from "../components/charts";
import { Alert, Button, Card, Select, Spinner } from "../components/ui";
import { api, API_URL, tokenStore } from "../lib/api";
import type { Area } from "../lib/types";
import { CATEGORY_LABEL, type Category } from "../lib/waste";

const DensityMap = lazy(() => import("../components/analytics/DensityMap"));

type Kpis = {
  pickups: { completed: number; missed: number; cancelled: number; open: number; completionRate: number | null };
  kgCollected: number;
  kgDiverted: number;
  diversionRate: number | null;
  co2eAvoidedKg: number;
  byCategory: Record<string, number>;
  households: { total: number; new: number; active: number; activeRate: number | null };
  scans: number;
  hubVisits: number;
  pointsEarned: number;
  redemptions: number;
};
interface Overview {
  range: { from: string; to: string };
  kpis: Kpis;
  previous: Kpis;
  daily: { date: string; completed: number; missed: number; kg: number }[];
  weekly: { week: string; scans: number; hubVisits: number; activeHouseholds: number }[];
  areas: {
    id: string;
    name: string;
    completed: number;
    missed: number;
    completionRate: number | null;
    kg: number;
    km: number;
    savedKm: number;
  }[];
  routes: {
    routes: number;
    distanceKm: number;
    baselineKm: number;
    savedKm: number;
    savedPct: number | null;
    fuelSavedL: number;
    co2SavedKg: number;
    avgStopsPerRoute: number;
    avgLoadPct: number;
    perDay: { date: string; km: number; baselineKm: number }[];
    baseline: string;
  };
  scans: {
    total: number;
    lowConfidencePct: number | null;
    correctedPct: number | null;
    threshold: number;
    byModel: { modelVersion: string; total: number; lowConfidencePct: number | null }[];
  };
}
interface AlertItem {
  id: string;
  severity: "high" | "medium" | "info";
  title: string;
  detail: string;
  recommendation: string;
  link?: string;
}

const PERIODS = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
];
const EXPORTS = [
  { id: "pickups", label: "Pickups" },
  { id: "routes", label: "Routes" },
  { id: "scans", label: "Scans" },
  { id: "hub-visits", label: "Hub visits" },
  { id: "points", label: "Points ledger" },
];
const PICKUPS: Series[] = [
  { key: "completed", label: "Completed", color: 0 },
  { key: "missed", label: "Missed", color: "critical" },
];
const ROUTE_KM: Series[] = [
  { key: "km", label: "Optimised route", color: 0 },
  { key: "baselineKm", label: "Nearest-stop baseline", color: 1 },
];
const ENGAGEMENT: Series[] = [
  { key: "scans", label: "Scans", color: 0 },
  { key: "hubVisits", label: "Hub check-ins", color: 1 },
];

const localIso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const rangeFor = (days: number) => {
  const to = new Date();
  return { from: localIso(new Date(to.getTime() - (days - 1) * 86_400_000)), to: localIso(to) };
};
const pctText = (v: number | null) => (v === null ? "—" : `${fmt(v)}%`);

const SEVERITY = {
  high: { icon: OctagonAlert, label: "Urgent", cls: "text-red-700 dark:text-red-400" },
  medium: { icon: AlertTriangle, label: "Attention", cls: "text-amber-700 dark:text-amber-400" },
  info: { icon: Info, label: "Info", cls: "text-slate-600 dark:text-slate-300" },
};

function Alerts() {
  const q = useQuery({
    queryKey: ["alerts"],
    queryFn: () => api<{ alerts: AlertItem[] }>("/api/analytics/alerts").then((r) => r.alerts),
  });
  return (
    <Card className="p-5">
      <h2 className="mb-3 font-semibold">Alerts and recommendations</h2>
      {q.isLoading && <Spinner />}
      {q.data?.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-400">Nothing needs attention right now.</p>
      )}
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {q.data?.map((a) => {
          const s = SEVERITY[a.severity];
          return (
            <li key={a.id} className="flex gap-3 py-2.5 text-sm">
              <s.icon className={`mt-0.5 h-4 w-4 shrink-0 ${s.cls}`} aria-hidden />
              <div className="flex-1">
                <p className="font-medium">
                  <span className={`mr-1.5 text-xs font-semibold uppercase ${s.cls}`}>{s.label}</span>
                  {a.title}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {a.detail} <span className="text-slate-700 dark:text-slate-300">{a.recommendation}</span>
                </p>
              </div>
              {a.link && (
                <Link
                  to={a.link}
                  className="self-center text-eco-700 dark:text-eco-500"
                  aria-label={`Go to fix: ${a.title}`}
                >
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Heatmap({ query }: { query: string }) {
  const [status, setStatus] = useState<"all" | "missed">("all");
  const q = useQuery({
    queryKey: ["heatmap", query, status],
    queryFn: () =>
      api<{ cells: { lat: number; lng: number; count: number }[]; max: number; total: number }>(
        `/api/analytics/heatmap?${query}&status=${status}`,
      ),
  });
  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-semibold">Where pickups happen</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Pickup density on a ~400 m grid{q.data ? ` · ${fmt(q.data.total)} pickups` : ""}
          </p>
        </div>
        <div className="w-44">
          <Select label="Show" value={status} onChange={(e) => setStatus(e.target.value as "all" | "missed")}>
            <option value="all">All pickups</option>
            <option value="missed">Missed pickups</option>
          </Select>
        </div>
      </div>
      <div className="h-80 overflow-hidden rounded-xl">
        {q.data && (
          <Suspense fallback={<Spinner />}>
            <DensityMap cells={q.data.cells} max={q.data.max} />
          </Suspense>
        )}
      </div>
      {q.data && q.data.max > 0 && (
        <div className="mt-2">
          <DensityLegend max={q.data.max} />
        </div>
      )}
    </Card>
  );
}

function Exports({ query }: { query: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const download = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/analytics/export/${id}.csv?${query}`, {
        headers: { Authorization: `Bearer ${tokenStore.get()}` },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Export failed (${res.status})`);
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `${id}.csv`;
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="p-5">
      <h2 className="font-semibold">Export (CSV)</h2>
      <p className="mb-3 text-xs text-slate-600 dark:text-slate-400">
        For the selected period and area. IDs only: no names, emails or addresses.
      </p>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        {EXPORTS.map((e) => (
          <Button key={e.id} variant="secondary" onClick={() => download(e.id)} disabled={busy !== null}>
            <Download className="h-4 w-4" /> {busy === e.id ? "Preparing…" : e.label}
          </Button>
        ))}
      </div>
    </Card>
  );
}

export default function AdminAnalytics() {
  const [days, setDays] = useState(30);
  const [areaId, setAreaId] = useState("");
  const { from, to } = rangeFor(days);
  const query = `from=${from}&to=${to}${areaId ? `&areaId=${areaId}` : ""}`;
  const areas = useQuery({
    queryKey: ["areas"],
    queryFn: () => api<{ areas: Area[] }>("/api/areas").then((r) => r.areas),
  });
  const q = useQuery({
    queryKey: ["overview", query],
    queryFn: () => api<Overview>(`/api/analytics/overview?${query}`),
  });
  const o = q.data;
  const cats = o
    ? Object.entries(o.kpis.byCategory).map(([c, kg]) => ({ category: CATEGORY_LABEL[c as Category] ?? c, kg }))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Analytics</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Computed live from pickups, routes, scans and check-ins
            {o ? ` · ${shortDate(o.range.from)} – ${shortDate(o.range.to)}` : ""}. Demo data is labelled in exports.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div
            className="flex rounded-xl border border-slate-200 p-1 dark:border-slate-800"
            role="tablist"
            aria-label="Period"
          >
            {PERIODS.map((p) => (
              <button
                key={p.days}
                role="tab"
                aria-selected={days === p.days}
                onClick={() => setDays(p.days)}
                className={`rounded-lg px-3 py-1.5 text-sm ${days === p.days ? "bg-eco-700 text-white" : "text-slate-600 dark:text-slate-300"}`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="w-44">
            <Select label="Area" value={areaId} onChange={(e) => setAreaId(e.target.value)}>
              <option value="">All areas</option>
              {areas.data?.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </div>

      <Alerts />

      {q.isLoading && <Spinner />}
      {q.error && <Alert>{q.error.message}</Alert>}
      {o && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile
              label="Pickups completed"
              value={fmt(o.kpis.pickups.completed)}
              sub={`${pctText(o.kpis.pickups.completionRate)} completion`}
              delta={{ current: o.kpis.pickups.completed, previous: o.previous.pickups.completed }}
            />
            <StatTile
              label="Waste collected"
              value={`${fmt(o.kpis.kgCollected)} kg`}
              sub={`${pctText(o.kpis.diversionRate)} diverted from landfill`}
              delta={{ current: o.kpis.kgCollected, previous: o.previous.kgCollected }}
            />
            <StatTile
              label="Active households"
              value={fmt(o.kpis.households.active)}
              sub={`${pctText(o.kpis.households.activeRate)} of ${fmt(o.kpis.households.total)} · ${o.kpis.households.new} new`}
              delta={{ current: o.kpis.households.active, previous: o.previous.households.active }}
            />
            <StatTile
              label="Route distance saved"
              value={`${fmt(o.routes.savedKm)} km`}
              sub={
                o.routes.routes
                  ? `${pctText(o.routes.savedPct)} shorter than baseline · ${o.routes.routes} routes`
                  : "No routes in this period"
              }
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <ChartCard
              title="Pickups per day"
              series={PICKUPS}
              columns={[
                { key: "date", label: "Date", format: (v) => shortDate(String(v)) },
                { key: "completed", label: "Completed" },
                { key: "missed", label: "Missed" },
                { key: "kg", label: "kg" },
              ]}
              rows={o.daily.some((d) => d.completed + d.missed) ? o.daily : []}
            >
              <StackedBars data={o.daily} x="date" series={PICKUPS} />
            </ChartCard>
            <ChartCard
              title="Waste collected by type"
              subtitle="kg; a mixed pickup's weight is split evenly between its types"
              columns={[
                { key: "category", label: "Type" },
                { key: "kg", label: "kg" },
              ]}
              rows={cats}
              footer={`≈ ${fmt(o.kpis.co2eAvoidedKg)} kg CO₂e avoided (estimate from editable per-type factors).`}
            >
              <HBars data={cats} label="category" value="kg" unit="kg" />
            </ChartCard>
            <ChartCard
              title="Route distance vs baseline"
              subtitle="km per day, all trucks"
              series={ROUTE_KM}
              columns={[
                { key: "date", label: "Date", format: (v) => shortDate(String(v)) },
                { key: "km", label: "Optimised km" },
                { key: "baselineKm", label: "Baseline km" },
              ]}
              rows={o.routes.perDay}
              footer={
                o.routes.routes
                  ? `${fmt(o.routes.fuelSavedL)} L diesel and ${fmt(o.routes.co2SavedKg)} kg CO₂ saved · ${fmt(o.routes.avgStopsPerRoute)} stops per route · trucks ${fmt(o.routes.avgLoadPct)}% full on average. Baseline: ${o.routes.baseline}`
                  : undefined
              }
            >
              <Lines data={o.routes.perDay} x="date" series={ROUTE_KM} unit="km" />
            </ChartCard>
            <ChartCard
              title="Household engagement"
              subtitle="Per week"
              series={ENGAGEMENT}
              columns={[
                { key: "week", label: "Week of", format: (v) => shortDate(String(v)) },
                { key: "scans", label: "Scans" },
                { key: "hubVisits", label: "Hub check-ins" },
                { key: "activeHouseholds", label: "Active households" },
              ]}
              rows={o.weekly.some((w) => w.scans + w.hubVisits + w.activeHouseholds) ? o.weekly : []}
              footer={`${fmt(o.kpis.pointsEarned)} points earned and ${o.kpis.redemptions} rewards redeemed in this period.`}
            >
              <Lines data={o.weekly} x="week" series={ENGAGEMENT} xFormat={(v) => `w/c ${shortDate(v)}`} />
            </ChartCard>
          </div>

          <Heatmap query={query} />

          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <Card className="p-5">
              <h3 className="mb-3 font-semibold">By area</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-left text-xs text-slate-600 dark:text-slate-400">
                    <tr>
                      <th className="py-1 font-medium">Area</th>
                      <th className="py-1 text-right font-medium">Completed</th>
                      <th className="py-1 text-right font-medium">Missed</th>
                      <th className="py-1 text-right font-medium">Completion</th>
                      <th className="py-1 text-right font-medium">kg</th>
                      <th className="py-1 text-right font-medium">Route km</th>
                      <th className="py-1 text-right font-medium">km saved</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {o.areas.map((a) => (
                      <tr key={a.id}>
                        <td className="py-1.5">{a.name}</td>
                        <td className="py-1.5 text-right">{fmt(a.completed)}</td>
                        <td className="py-1.5 text-right">{fmt(a.missed)}</td>
                        <td className="py-1.5 text-right">{pctText(a.completionRate)}</td>
                        <td className="py-1.5 text-right">{fmt(a.kg)}</td>
                        <td className="py-1.5 text-right">{fmt(a.km)}</td>
                        <td className="py-1.5 text-right">{fmt(a.savedKm)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
            <Card className="p-5">
              <h3 className="mb-3 font-semibold">Sorting Assistant</h3>
              <p className="text-sm">
                {fmt(o.scans.total)} scans · <strong>{pctText(o.scans.lowConfidencePct)}</strong> below{" "}
                {Math.round(o.scans.threshold * 100)}% confidence · <strong>{pctText(o.scans.correctedPct)}</strong>{" "}
                corrected by households
              </p>
              <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                {o.scans.byModel.map((m) => (
                  <li key={m.modelVersion}>
                    <code>{m.modelVersion}</code>: {fmt(m.total)} scans, {pctText(m.lowConfidencePct)} low-confidence
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Exports query={query} />
        </>
      )}
    </div>
  );
}
