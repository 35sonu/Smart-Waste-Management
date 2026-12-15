import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Navigation, Play, Truck, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Alert, Button, Card, Field, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { SLOT_LABEL } from "../lib/pickups";
import { clock, directionsTo, ROUTE_STATUS_LABEL, type Route, type RouteStop } from "../lib/routes";
import { CATEGORY_LABEL } from "../lib/waste";

const RouteMap = lazy(() => import("../components/routes/RouteMap"));

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function StopCard({ routeId, stop, next }: { routeId: string; stop: RouteStop; next: boolean }) {
  const qc = useQueryClient();
  const [weight, setWeight] = useState(String(stop.pickup.estWeightKg));
  const [sortedOk, setSortedOk] = useState(true);
  const record = useMutation({
    mutationFn: (outcome: "completed" | "missed") =>
      api<{ route: Route; awards: { points: number }[] }>(`/api/routes/${routeId}/stops/${stop.id}`, {
        method: "POST",
        body:
          outcome === "completed"
            ? { outcome, actualWeightKg: Number(weight), sortingVerified: sortedOk }
            : { outcome },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-routes"] }),
  });
  const done = stop.status !== "pending";

  return (
    <li>
      <Card className={`space-y-3 p-4 ${next ? "ring-2 ring-eco-600" : ""} ${done ? "opacity-70" : ""}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="font-semibold">
              <span className="mr-2 inline-grid h-6 w-6 place-items-center rounded-full bg-slate-900 text-xs text-white dark:bg-slate-200 dark:text-slate-900">
                {stop.seq}
              </span>
              {stop.household}
              {next && <span className="ml-2 text-xs font-medium text-eco-700 dark:text-eco-500">Next stop</span>}
            </p>
            <p className="text-sm">{stop.address.line1}</p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              ETA {clock(stop.etaMin)} · {SLOT_LABEL[stop.pickup.slot]} slot ·{" "}
              {stop.pickup.categories.map((c) => CATEGORY_LABEL[c]).join(", ")} · ~{stop.pickup.estWeightKg} kg
            </p>
            {stop.pickup.notes && <p className="text-sm italic">“{stop.pickup.notes}”</p>}
          </div>
          <a href={directionsTo(stop.address.lat, stop.address.lng)} target="_blank" rel="noreferrer">
            <Button variant="secondary">
              <Navigation className="h-4 w-4" /> Navigate
            </Button>
          </a>
        </div>
        {done ? (
          <p className="text-sm font-medium">
            {stop.status === "completed"
              ? `Collected${stop.pickup.actualWeightKg != null ? `, ${stop.pickup.actualWeightKg} kg` : ""}${stop.pickup.sortingVerified ? ", sorted correctly" : ""}`
              : "Missed"}
          </p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-32">
              <Field
                label="Weight (kg)"
                type="number"
                min={0}
                max={500}
                step={0.5}
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input
                type="checkbox"
                className="accent-eco-600"
                checked={sortedOk}
                onChange={(e) => setSortedOk(e.target.checked)}
              />
              Waste was sorted correctly
            </label>
            <Button onClick={() => record.mutate("completed")} disabled={record.isPending}>
              <Check className="h-4 w-4" /> Collected
            </Button>
            <Button variant="ghost" onClick={() => record.mutate("missed")} disabled={record.isPending}>
              <X className="h-4 w-4" /> Missed
            </Button>
          </div>
        )}
        {record.error && <Alert>{record.error.message}</Alert>}
      </Card>
    </li>
  );
}

function RouteView({ route }: { route: Route }) {
  const qc = useQueryClient();
  const start = useMutation({
    mutationFn: () => api(`/api/routes/${route.id}/start`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-routes"] }),
  });
  const nextId = route.stops.find((s) => s.status === "pending")?.id;

  return (
    <section className="space-y-4" aria-label={`Route ${route.vehicle.code}`}>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-lg font-semibold">
            <Truck className="h-5 w-5" /> {route.vehicle.code} · {route.area.name}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {ROUTE_STATUS_LABEL[route.status]} · {route.progress.done}/{route.progress.total} stops done ·{" "}
            {route.distanceKm} km · about {Math.round(route.durationMin)} min
          </p>
        </div>
        {route.status === "planned" && (
          <Button onClick={() => start.mutate()} disabled={start.isPending}>
            <Play className="h-4 w-4" /> Start route
          </Button>
        )}
      </Card>
      {start.error && <Alert>{start.error.message}</Alert>}
      <Suspense fallback={<Spinner label="Loading map…" />}>
        <RouteMap routes={[route]} height="h-72" />
      </Suspense>
      <ol className="space-y-3">
        {route.stops.map((s) => (
          <StopCard key={s.id} routeId={route.id} stop={s} next={s.id === nextId && route.status !== "planned"} />
        ))}
      </ol>
    </section>
  );
}

/** Collector: the day's assigned route, in order, with navigation and stop recording. */
export default function CollectorRoute() {
  const [date, setDate] = useState(today());
  const mine = useQuery({
    queryKey: ["my-routes", date],
    queryFn: () => api<{ routes: Route[] }>(`/api/routes/mine?date=${date}`).then((r) => r.routes),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Truck className="h-6 w-6 text-eco-600" /> My route
        </h1>
        <div className="w-44">
          <Field label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      {mine.isPending ? (
        <Spinner />
      ) : mine.error ? (
        <Alert>{mine.error.message}</Alert>
      ) : mine.data.length === 0 ? (
        <Alert tone="info">No route is assigned to you on this day.</Alert>
      ) : (
        mine.data.map((r) => <RouteView key={r.id} route={r} />)
      )}
    </div>
  );
}
