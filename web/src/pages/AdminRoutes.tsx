import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, Route as RouteIcon, Truck } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Alert, Button, Card, Field, Select, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { SLOT_LABEL } from "../lib/pickups";
import { clock, ROUTE_COLORS, ROUTE_STATUS_LABEL, type PlanResponse, type Route, type Unrouted } from "../lib/routes";
import type { Area } from "../lib/types";
import { CATEGORY_LABEL } from "../lib/waste";

const RouteMap = lazy(() => import("../components/routes/RouteMap"));

const tomorrow = () => {
  const d = new Date(Date.now() + 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
      <p className="text-xs text-slate-600 dark:text-slate-400">{label}</p>
      <p className="text-xl font-bold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-slate-600 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

function RouteCard({
  route,
  color,
  collectors,
}: {
  route: Route;
  color: string;
  collectors: { id: string; name: string }[];
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const assign = useMutation({
    mutationFn: (collectorId: string | null) =>
      api(`/api/routes/${route.id}`, { method: "PATCH", body: { collectorId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["routes"] }),
  });
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 font-semibold">
            <span className="h-3 w-3 rounded-full" style={{ background: color }} aria-hidden />
            <Truck className="h-4 w-4" /> {route.vehicle.code}
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium dark:bg-slate-800">
              {ROUTE_STATUS_LABEL[route.status]}
            </span>
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {route.stops.length} stops · {route.distanceKm} km · {Math.round(route.durationMin)} min · {route.loadKg}/
            {route.vehicle.capacityKg} kg · {route.savingsPct}% shorter than baseline
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {route.fuelL} L diesel · {route.co2Kg} kg CO₂ · progress {route.progress.done}/{route.progress.total}
          </p>
        </div>
        <div className="w-56">
          <Select
            label="Collector"
            value={route.collector?.id ?? ""}
            disabled={assign.isPending || route.status !== "planned"}
            onChange={(e) => assign.mutate(e.target.value || null)}
          >
            <option value="">Unassigned</option>
            {collectors.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {assign.error && <Alert>{assign.error.message}</Alert>}
      <Button variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "Hide stops" : "Show stops"}
      </Button>
      {open && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-1 pr-3">#</th>
                <th className="pr-3">ETA</th>
                <th className="pr-3">Slot</th>
                <th className="pr-3">Household</th>
                <th className="pr-3">Address</th>
                <th className="pr-3">Waste</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {route.stops.map((s) => (
                <tr key={s.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="py-1 pr-3 tabular-nums">{s.seq}</td>
                  <td className="pr-3 tabular-nums">{clock(s.etaMin)}</td>
                  <td className="pr-3">{SLOT_LABEL[s.pickup.slot]}</td>
                  <td className="pr-3">{s.household}</td>
                  <td className="pr-3">{s.address.line1}</td>
                  <td className="pr-3">
                    {s.pickup.categories.map((c) => CATEGORY_LABEL[c]).join(", ")} · {s.pickup.estWeightKg} kg
                  </td>
                  <td>{s.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function UnroutedList({ items }: { items: Unrouted[] }) {
  if (!items.length) return null;
  return (
    <Card className="space-y-2 p-4">
      <h3 className="font-semibold">Not on a route ({items.length})</h3>
      <ul className="space-y-1 text-sm">
        {items.map((p) => (
          <li key={p.id}>
            {p.household}, {p.address} · {SLOT_LABEL[p.slot]} · {p.categories.map((c) => CATEGORY_LABEL[c]).join(", ")}
            {p.reason ? (
              <span className="text-amber-700 dark:text-amber-400"> · {p.reason}</span>
            ) : (
              <span className="text-slate-600 dark:text-slate-400"> · not planned yet</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Admin: plan a day's routes per area, see them on a map, compare to the baseline, assign collectors. */
export default function AdminRoutes() {
  const qc = useQueryClient();
  const [date, setDate] = useState(tomorrow());
  const areas = useQuery({
    queryKey: ["areas"],
    queryFn: () => api<{ areas: Area[] }>("/api/areas").then((r) => r.areas),
  });
  const [areaId, setAreaId] = useState("");
  const area = areaId || areas.data?.[0]?.id || "";

  const day = useQuery({
    queryKey: ["routes", date, area],
    queryFn: () => api<{ routes: Route[]; unrouted: Unrouted[] }>(`/api/routes?date=${date}&areaId=${area}`),
    enabled: Boolean(area),
  });
  const collectors = useQuery({
    queryKey: ["collectors", area],
    queryFn: () =>
      api<{ collectors: { id: string; name: string }[] }>(`/api/routes/collectors?areaId=${area}`).then(
        (r) => r.collectors,
      ),
    enabled: Boolean(area),
  });
  const plan = useMutation({
    mutationFn: () => api<PlanResponse>("/api/routes/plan", { method: "POST", body: { date, areaId: area } }),
    onSuccess: (r) => qc.setQueryData(["routes", date, area], { routes: r.routes, unrouted: r.unrouted }),
  });
  const result = plan.data;
  const routes = day.data?.routes ?? [];
  const started = routes.some((r) => r.status !== "planned");
  const totals = routes.length
    ? {
        km: routes.reduce((a, r) => a + r.distanceKm, 0),
        base: routes.reduce((a, r) => a + r.baselineDistanceKm, 0),
        co2: routes.reduce((a, r) => a + r.co2Kg, 0),
        stops: routes.reduce((a, r) => a + r.stops.length, 0),
      }
    : null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <RouteIcon className="h-6 w-6 text-eco-600" /> Route planning
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Plan a day's collection routes for an area. Re-planning replaces routes that haven't started.
        </p>
      </div>

      <Card className="flex flex-wrap items-end gap-3">
        <div className="w-44">
          <Field
            label="Date"
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              plan.reset();
            }}
          />
        </div>
        <div className="w-44">
          <Select
            label="Area"
            value={area}
            onChange={(e) => {
              setAreaId(e.target.value);
              plan.reset();
            }}
          >
            {areas.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </div>
        <Button onClick={() => plan.mutate()} disabled={!area || plan.isPending || started}>
          {plan.isPending ? "Optimising… (about 5 s)" : routes.length ? "Re-plan routes" : "Plan routes"}
        </Button>
        {started && (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Collection has started; this day can't be re-planned.
          </p>
        )}
      </Card>

      {plan.error && <Alert>{plan.error.message}</Alert>}
      {result?.message && <Alert tone="info">{result.message}</Alert>}

      {day.isPending && area ? (
        <Spinner />
      ) : day.error ? (
        <Alert>{day.error.message}</Alert>
      ) : (
        <>
          {totals && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Trucks · stops" value={`${routes.length} · ${totals.stops}`} />
              <Stat
                label="Planned distance"
                value={`${totals.km.toFixed(1)} km`}
                hint={`baseline ${totals.base.toFixed(1)} km`}
              />
              <Stat
                label="Shorter than baseline"
                value={`${totals.base > 0 ? (((totals.base - totals.km) / totals.base) * 100).toFixed(1) : "0"}%`}
              />
              <Stat
                label="Estimated CO₂"
                value={`${totals.co2.toFixed(1)} kg`}
                hint={`${(totals.km > 0 ? (totals.co2 / totals.km) * (totals.base - totals.km) : 0).toFixed(1)} kg less than baseline`}
              />
            </div>
          )}
          {routes.length > 0 && (
            <>
              <Suspense fallback={<Spinner label="Loading map…" />}>
                <RouteMap routes={routes} />
              </Suspense>
              <p className="flex gap-2 text-xs text-slate-600 dark:text-slate-400">
                <Info className="h-4 w-4 shrink-0" />
                Baseline: the same stops on the same truck, slot by slot in nearest-neighbour order. Distances are
                straight-line × 1.3 road factor at 18 km/h with 4 min per stop (editable in settings); the map draws
                straight legs.
              </p>
              <div className="space-y-3">
                {routes.map((r, i) => (
                  <RouteCard
                    key={r.id}
                    route={r}
                    color={ROUTE_COLORS[i % ROUTE_COLORS.length]}
                    collectors={collectors.data ?? []}
                  />
                ))}
              </div>
            </>
          )}
          {!routes.length && !result?.message && <Alert tone="info">No routes planned for this day yet.</Alert>}
          <UnroutedList items={day.data?.unrouted ?? []} />
        </>
      )}
    </div>
  );
}
