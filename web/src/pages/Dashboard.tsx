import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarClock, Camera, MapPin, Truck } from "lucide-react";
import { Link, Navigate } from "react-router";
import { ChartCard, fmt, Lines, shortDate, StackedBars, StatTile, type Series } from "../components/charts";
import { Alert, Card, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, type Challenge, type RewardsSummary } from "../lib/rewards";
import { CATEGORY_LABEL, type Category } from "../lib/waste";

interface HouseholdData {
  weeks: { week: string; scans: number; pickups: number; hubVisits: number; points: number }[];
  upcoming: { id: string; date: string; slot: string; categories: Category[]; status: string; address: string }[];
  sorting: { scans: number; corrected: number; collectorChecks: number; sortedRightPct: number | null };
  pickups: { completed: number; missed: number };
  monthlyRank: { rank: number; points: number; of: number } | null;
}

interface CollectorData {
  today: { routes: number; stops: number; done: number; missed: number; km: number };
  last30: {
    routes: number;
    stopsCompleted: number;
    stopsMissed: number;
    completionRate: number | null;
    kgCollected: number;
    km: number;
    savedKm: number;
    sortingChecks: number;
    sortedRightPct: number | null;
  };
  days: { date: string; done: number; missed: number }[];
}

const ACTIVITY: Series[] = [
  { key: "scans", label: "Items scanned", color: 0 },
  { key: "pickups", label: "Pickups completed", color: 1 },
  { key: "hubVisits", label: "Hub check-ins", color: 2 },
];
const SLOT: Record<string, string> = { morning: "8–11", afternoon: "13–16", evening: "17–20" };
const weekLabel = (iso: string) => `w/c ${shortDate(iso)}`;

function HouseholdDashboard({ name }: { name: string }) {
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api<HouseholdData>("/api/dashboard/me") });
  const wallet = useQuery({ queryKey: ["rewards"], queryFn: () => api<RewardsSummary>("/api/rewards/me") });
  const challenges = useQuery({
    queryKey: ["challenges"],
    queryFn: () => api<{ challenges: Challenge[] }>("/api/rewards/challenges").then((r) => r.challenges),
  });
  if (dash.isLoading || wallet.isLoading) return <Spinner />;
  if (dash.error || wallet.error) return <Alert>{(dash.error ?? wallet.error)!.message}</Alert>;
  const d = dash.data!;
  const w = wallet.data!;
  const joined = challenges.data?.filter((c) => c.joined && !c.completedAt) ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Hi, {name.split(" ")[0]}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Your recycling at a glance. Every number comes from what you've done.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile
          label="Points balance"
          value={`${fmt(w.balance)}`}
          sub={`${w.level.name} · ${w.streakDays}-day streak`}
        />
        <StatTile
          label="Recycled"
          value={`${fmt(w.impact.kgDiverted)} kg`}
          sub={`≈ ${fmt(w.impact.co2eAvoidedKg)} kg CO₂e avoided (estimate)`}
        />
        <StatTile
          label="Pickups completed"
          value={fmt(d.pickups.completed)}
          sub={d.pickups.missed ? `${d.pickups.missed} missed` : "None missed"}
        />
        <StatTile
          label="This month's rank"
          value={d.monthlyRank ? `#${d.monthlyRank.rank}` : "—"}
          sub={
            d.monthlyRank
              ? `of ${d.monthlyRank.of} households · ${d.monthlyRank.points} pts`
              : "Earn points to get ranked"
          }
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Your activity"
          subtitle="Last 12 weeks"
          series={ACTIVITY}
          columns={[
            { key: "week", label: "Week of", format: (v) => shortDate(String(v)) },
            { key: "scans", label: "Scans" },
            { key: "pickups", label: "Pickups" },
            { key: "hubVisits", label: "Hub check-ins" },
          ]}
          rows={d.weeks.some((x) => x.scans + x.pickups + x.hubVisits) ? d.weeks : []}
        >
          <StackedBars data={d.weeks} x="week" series={ACTIVITY} xFormat={weekLabel} />
        </ChartCard>
        <ChartCard
          title="Points earned"
          subtitle="Per week, last 12 weeks"
          columns={[
            { key: "week", label: "Week of", format: (v) => shortDate(String(v)) },
            { key: "points", label: "Points" },
          ]}
          rows={d.weeks.some((x) => x.points) ? d.weeks : []}
        >
          <Lines
            data={d.weeks}
            x="week"
            series={[{ key: "points", label: "Points", color: 0 }]}
            xFormat={weekLabel}
            unit="pts"
          />
        </ChartCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <CalendarClock className="h-4 w-4" /> Next pickups
          </h3>
          {d.upcoming.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">Nothing booked.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.upcoming.map((p) => (
                <li key={p.id}>
                  <span className="font-medium">{formatDate(p.date)}</span> · {SLOT[p.slot] ?? p.slot}
                  <span className="block text-xs text-slate-600 dark:text-slate-400">
                    {p.address} · {p.categories.map((c) => CATEGORY_LABEL[c] ?? c).join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/schedule" className="mt-3 inline-flex items-center gap-1 text-sm text-eco-700 dark:text-eco-500">
            Manage pickups <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Card>
        <Card className="p-5">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <Camera className="h-4 w-4" /> Sorting
          </h3>
          <p className="text-sm">
            {d.sorting.scans} item{d.sorting.scans === 1 ? "" : "s"} scanned
            {d.sorting.corrected > 0 && `, ${d.sorting.corrected} corrected by you`}.
          </p>
          <p className="mt-1 text-sm">
            {d.sorting.sortedRightPct === null
              ? "Collectors haven't checked your sorting yet."
              : `Collectors found your waste sorted right ${d.sorting.sortedRightPct}% of the time (${d.sorting.collectorChecks} checks).`}
          </p>
          <Link to="/sort" className="mt-3 inline-flex items-center gap-1 text-sm text-eco-700 dark:text-eco-500">
            Scan an item <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Card>
        <Card className="p-5">
          <h3 className="mb-3 flex items-center gap-2 font-semibold">
            <MapPin className="h-4 w-4" /> Your challenges
          </h3>
          {joined.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">You're not in a running challenge.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {joined.map((c) => (
                <li key={c.id}>
                  {c.title}
                  <span className="block text-xs text-slate-600 dark:text-slate-400">
                    {c.progress} of {c.target} · +{c.points} pts · ends {formatDate(c.endsAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link to="/community" className="mt-3 inline-flex items-center gap-1 text-sm text-eco-700 dark:text-eco-500">
            Browse challenges <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </Card>
      </div>
    </div>
  );
}

const STOPS: Series[] = [
  { key: "done", label: "Collected", color: 0 },
  { key: "missed", label: "Missed", color: "critical" },
];

function CollectorDashboard({ name }: { name: string }) {
  const q = useQuery({
    queryKey: ["collectorDashboard"],
    queryFn: () => api<CollectorData>("/api/dashboard/collector"),
  });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <Alert>{q.error.message}</Alert>;
  const { today, last30, days } = q.data!;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Hi, {name.split(" ")[0]}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {today.routes
              ? `Today: ${today.done} of ${today.stops} stops done${today.missed ? `, ${today.missed} missed` : ""} · ${fmt(today.km)} km planned`
              : "No route assigned for today."}
          </p>
        </div>
        <Link
          to="/collector"
          className="inline-flex items-center gap-1 rounded-xl bg-eco-700 px-4 py-2 text-sm font-medium text-white hover:bg-eco-800"
        >
          <Truck className="h-4 w-4" /> Open my route
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Stops collected" value={fmt(last30.stopsCompleted)} sub="Last 30 days" />
        <StatTile
          label="Completion rate"
          value={last30.completionRate === null ? "—" : `${fmt(last30.completionRate)}%`}
          sub={`${last30.stopsMissed} missed`}
        />
        <StatTile label="Waste collected" value={`${fmt(last30.kgCollected)} kg`} sub="Last 30 days" />
        <StatTile
          label="Distance driven"
          value={`${fmt(last30.km)} km`}
          sub={`${fmt(last30.savedKm)} km saved vs the nearest-stop baseline`}
        />
      </div>
      <ChartCard
        title="Stops per day"
        subtitle="Last 14 days"
        series={STOPS}
        columns={[
          { key: "date", label: "Date", format: (v) => shortDate(String(v)) },
          { key: "done", label: "Collected" },
          { key: "missed", label: "Missed" },
        ]}
        rows={days.some((x) => x.done + x.missed) ? days : []}
        footer={
          last30.sortedRightPct !== null
            ? `You checked sorting at ${last30.sortingChecks} stops; ${last30.sortedRightPct}% were sorted right.`
            : undefined
        }
      >
        <StackedBars data={days} x="date" series={STOPS} />
      </ChartCard>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  if (!user) return null;
  if (user.role === "admin") return <Navigate to="/admin/analytics" replace />;
  return user.role === "collector" ? <CollectorDashboard name={user.name} /> : <HouseholdDashboard name={user.name} />;
}
