import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, LocateFixed, MapPin, Navigation, Phone, Recycle, Search } from "lucide-react";
import { lazy, Suspense, useCallback, useState } from "react";
import { Link } from "react-router";
import { Alert, Button, Card, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { currentPosition, type CheckInResponse, type Hub } from "../lib/hubs";
import { CATEGORIES, CATEGORY_LABEL, type Category } from "../lib/waste";

const HubMap = lazy(() => import("../components/hubs/HubMap"));

function CheckInButton({ hub, visited }: { hub: Hub; visited: boolean }) {
  const qc = useQueryClient();
  const check = useMutation({
    mutationFn: async () => {
      const pos = await currentPosition();
      return api<CheckInResponse>(`/api/hubs/${hub.id}/check-in`, { method: "POST", body: pos });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hub-visits"] });
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  if (visited || check.isSuccess)
    return (
      <div className="space-y-2">
        <p className="text-sm font-medium text-eco-700 dark:text-eco-500">Checked in today</p>
        {check.data && (
          <Alert tone="success">
            {check.data.points.awarded > 0
              ? `+${check.data.points.awarded} points · balance ${check.data.points.balance}${check.data.points.levelUp ? ` · Level up: ${check.data.points.levelUp.to}!` : ""}`
              : "Checked in. You've reached today's limit for hub points."}
          </Alert>
        )}
      </div>
    );
  return (
    <div className="space-y-2">
      <Button
        onClick={() => check.mutate()}
        disabled={check.isPending || !hub.openNow}
        title={hub.openNow ? undefined : "Check-in opens during opening hours"}
      >
        <MapPin className="h-4 w-4" /> {check.isPending ? "Checking your location…" : "Check in here"}
      </Button>
      {check.error && <Alert>{check.error.message}</Alert>}
    </div>
  );
}

function HubCard({
  hub,
  selected,
  visited,
  onSelect,
}: {
  hub: Hub;
  selected: boolean;
  visited: boolean;
  onSelect: () => void;
}) {
  const { user } = useAuth();
  return (
    <li id={`hub-${hub.id}`}>
      <Card className={`space-y-3 p-4 ${selected ? "ring-2 ring-eco-600" : ""}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <button className="text-left" onClick={onSelect}>
            <p className="font-semibold hover:underline">{hub.name}</p>
            <p className="text-sm text-slate-600 dark:text-slate-400">{hub.address}</p>
          </button>
          <div className="text-right text-sm">
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${hub.openNow ? "bg-eco-100 text-eco-700 dark:bg-eco-900/40 dark:text-eco-500" : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"}`}
            >
              {hub.openNow ? "Open now" : "Closed"}
            </span>
            {hub.distanceKm != null && <p className="mt-1 font-medium tabular-nums">{hub.distanceKm} km</p>}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {hub.materials.map((m) => (
            <span key={m} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">
              {CATEGORY_LABEL[m]}
            </span>
          ))}
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
          <span className="flex items-center gap-1">
            <Clock className="h-4 w-4" /> {hub.todaysHours ? `Today ${hub.todaysHours}` : "Closed today"}
          </span>
          {hub.phone && (
            <a href={`tel:${hub.phone.replace(/\s/g, "")}`} className="flex items-center gap-1 hover:underline">
              <Phone className="h-4 w-4" /> {hub.phone}
            </a>
          )}
        </p>
        <div className="flex flex-wrap items-start gap-2">
          <a href={hub.directionsUrl} target="_blank" rel="noreferrer">
            <Button variant="secondary">
              <Navigation className="h-4 w-4" /> Directions
            </Button>
          </a>
          {user?.role === "household" ? (
            <CheckInButton hub={hub} visited={visited} />
          ) : !user ? (
            <Link
              to="/login"
              state={{ from: "/hubs" }}
              className="self-center text-sm text-eco-700 hover:underline dark:text-eco-500"
            >
              Sign in to check in and earn points
            </Link>
          ) : null}
        </div>
      </Card>
    </li>
  );
}

/** Recycling hubs: map with clusters, filters, distance from you, directions and check-in. */
export default function Hubs() {
  const { user } = useAuth();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [openNow, setOpenNow] = useState(false);
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const params = new URLSearchParams();
  if (q.trim()) params.set("q", q.trim());
  if (category) params.set("category", category);
  if (openNow) params.set("openNow", "true");
  if (me) {
    params.set("lat", String(me.lat));
    params.set("lng", String(me.lng));
  }
  const hubs = useQuery({
    queryKey: ["hubs", params.toString()],
    queryFn: () => api<{ hubs: Hub[] }>(`/api/hubs?${params}`).then((r) => r.hubs),
    placeholderData: keepPreviousData,
  });
  const visits = useQuery({
    queryKey: ["hub-visits"],
    queryFn: () => api<{ hubIds: string[] }>("/api/hubs/visits/today").then((r) => new Set(r.hubIds)),
    enabled: user?.role === "household",
  });

  const locate = () =>
    currentPosition()
      .then((p) => {
        setLocError(null);
        setMe({ lat: p.lat, lng: p.lng });
      })
      .catch((e: Error) => setLocError(e.message));
  const select = useCallback((id: string) => {
    setSelectedId(id);
    document.getElementById(`hub-${id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  const list = hubs.data ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Recycle className="h-6 w-6 text-eco-600" /> Recycling hubs
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Find a drop-off point that takes what you have. Check in when you visit to earn points.
        </p>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search hubs</span>
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by name or area"
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="accent-eco-600"
              checked={openNow}
              onChange={(e) => setOpenNow(e.target.checked)}
            />
            Open now
          </label>
          <Button variant="secondary" onClick={locate}>
            <LocateFixed className="h-4 w-4" /> {me ? "Update my location" : "Near me"}
          </Button>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by material">
          {(["", ...CATEGORIES] as const).map((c) => (
            <button
              key={c || "all"}
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={`rounded-full border px-3 py-1 text-sm ${category === c ? "border-eco-600 bg-eco-50 font-medium dark:bg-eco-900/30" : "border-slate-300 dark:border-slate-700"}`}
            >
              {c ? CATEGORY_LABEL[c] : "All materials"}
            </button>
          ))}
        </div>
        {locError && <Alert tone="info">{locError}</Alert>}
      </Card>

      {hubs.error ? (
        <Alert>{hubs.error.message}</Alert>
      ) : hubs.isPending ? (
        <Spinner />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
          <Suspense fallback={<Spinner label="Loading map…" />}>
            <HubMap hubs={list} me={me} selectedId={selectedId} onSelect={select} />
          </Suspense>
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {list.length} hub{list.length === 1 ? "" : "s"}
              {me ? ", nearest first" : ""}
            </p>
            {list.length === 0 ? (
              <Alert tone="info">No hubs match these filters.</Alert>
            ) : (
              <ul className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
                {list.map((h) => (
                  <HubCard
                    key={h.id}
                    hub={h}
                    selected={h.id === selectedId}
                    visited={visits.data?.has(h.id) ?? false}
                    onSelect={() => select(h.id)}
                  />
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
