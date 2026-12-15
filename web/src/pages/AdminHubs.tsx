import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, QrCode, Recycle } from "lucide-react";
import { lazy, Suspense, useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { WEEKDAYS, type AdminHub } from "../lib/hubs";
import { CATEGORIES, CATEGORY_LABEL, type Category } from "../lib/waste";

const MapPicker = lazy(() => import("../components/schedule/MapPicker"));

type DayHours = { open: boolean; from: string; to: string };
const defaultWeek = (): DayHours[] => WEEKDAYS.map((_, d) => ({ open: d !== 0, from: "09:00", to: "18:00" }));

function HubForm({ hub, onDone }: { hub: AdminHub | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(hub?.name ?? "");
  const [address, setAddress] = useState(hub?.address ?? "");
  const [phone, setPhone] = useState(hub?.phone ?? "");
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(hub ? { lat: hub.lat, lng: hub.lng } : null);
  const [materials, setMaterials] = useState<Category[]>(hub?.materials ?? ["plastic", "paper"]);
  const [active, setActive] = useState(hub?.active ?? true);
  const [week, setWeek] = useState<DayHours[]>(() => {
    if (!hub) return defaultWeek();
    return WEEKDAYS.map((_, d) => {
      const h = hub.hours.find((x) => x.day === d);
      return h ? { open: true, from: h.open, to: h.close } : { open: false, from: "09:00", to: "18:00" };
    });
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name,
        address,
        phone: phone || null,
        ...pin,
        materials,
        active,
        hours: week.flatMap((d, day) => (d.open ? [{ day, open: d.from, close: d.to }] : [])),
      };
      return hub ? api(`/api/hubs/${hub.id}`, { method: "PATCH", body }) : api("/api/hubs", { method: "POST", body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-hubs"] });
      qc.invalidateQueries({ queryKey: ["hubs"] });
      onDone();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  const setDay = (i: number, patch: Partial<DayHours>) =>
    setWeek((w) => w.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <form onSubmit={submit} className="space-y-4" aria-label={hub ? "Edit hub" : "New hub"}>
      <div className="grid gap-3 md:grid-cols-3">
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} required minLength={3} />
        <Field label="Address" value={address} onChange={(e) => setAddress(e.target.value)} required minLength={5} />
        <Field label="Phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Accepted materials</legend>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => {
            const on = materials.includes(c);
            return (
              <label
                key={c}
                className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${on ? "border-eco-600 bg-eco-50 font-medium dark:bg-eco-900/30" : "border-slate-300 dark:border-slate-700"}`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => setMaterials(on ? materials.filter((x) => x !== c) : [...materials, c])}
                />
                {CATEGORY_LABEL[c]}
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Opening hours</legend>
        <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {week.map((d, i) => (
            <div key={i} className="flex items-center gap-2 text-sm">
              <label className="flex w-14 items-center gap-1">
                <input
                  type="checkbox"
                  className="accent-eco-600"
                  checked={d.open}
                  onChange={(e) => setDay(i, { open: e.target.checked })}
                  aria-label={`Open on ${WEEKDAYS[i]}`}
                />
                {WEEKDAYS[i]}
              </label>
              <input
                type="time"
                aria-label={`${WEEKDAYS[i]} opens`}
                value={d.from}
                disabled={!d.open}
                onChange={(e) => setDay(i, { from: e.target.value })}
                className="rounded-lg border border-slate-300 px-1 py-0.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="time"
                aria-label={`${WEEKDAYS[i]} closes`}
                value={d.to}
                disabled={!d.open}
                onChange={(e) => setDay(i, { to: e.target.value })}
                className="rounded-lg border border-slate-300 px-1 py-0.5 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          ))}
        </div>
      </fieldset>
      <div className="space-y-1">
        <p className="text-sm font-medium">Location (click the map)</p>
        <Suspense fallback={<Spinner label="Loading map…" />}>
          <MapPicker value={pin} onChange={setPin} />
        </Suspense>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="accent-eco-600"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        Active (shown to the public)
      </label>
      {save.error && <Alert>{save.error.message}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" disabled={!pin || materials.length === 0 || save.isPending}>
          {save.isPending ? "Saving…" : hub ? "Save changes" : "Create hub"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function QrPanel({ hub }: { hub: AdminHub }) {
  const qc = useQueryClient();
  const qr = useQuery({
    queryKey: ["hub-qr", hub.id],
    queryFn: () => api<{ url: string; svg: string }>(`/api/hubs/${hub.id}/qr`),
  });
  const rotate = useMutation({
    mutationFn: () => api(`/api/hubs/${hub.id}/qr/rotate`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hub-qr", hub.id] }),
  });
  if (qr.isPending) return <Spinner />;
  if (qr.error) return <Alert>{qr.error.message}</Alert>;
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.data.svg)}`;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <img src={src} alt={`QR code for ${hub.name}`} className="h-40 w-40 rounded-lg bg-white p-1" />
      <div className="space-y-2 text-sm">
        <p className="text-slate-600 dark:text-slate-400">
          Print this at the hub. Scanning it opens the check-in page.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href={src} download={`${hub.name.replace(/[^\w-]+/g, "-")}-qr.svg`}>
            <Button variant="secondary">Download SVG</Button>
          </a>
          <Button
            variant="ghost"
            disabled={rotate.isPending}
            onClick={() => confirm("Make a new QR code? Printed posters will stop working.") && rotate.mutate()}
          >
            New code
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Admin: hubs with their materials, hours, visits, editing and QR posters. */
export default function AdminHubs() {
  const list = useQuery({
    queryKey: ["admin-hubs"],
    queryFn: () => api<{ hubs: AdminHub[] }>("/api/hubs/admin/all").then((r) => r.hubs),
  });
  const [editing, setEditing] = useState<AdminHub | "new" | null>(null);
  const [qrFor, setQrFor] = useState<string | null>(null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Recycle className="h-6 w-6 text-eco-600" /> Hubs
        </h1>
        <Button onClick={() => setEditing("new")}>
          <Plus className="h-4 w-4" /> New hub
        </Button>
      </div>
      {editing && (
        <Card>
          <HubForm
            key={editing === "new" ? "new" : editing.id}
            hub={editing === "new" ? null : editing}
            onDone={() => setEditing(null)}
          />
        </Card>
      )}
      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : (
        <ul className="space-y-3">
          {list.data.map((h) => (
            <li key={h.id}>
              <Card className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      {h.name}{" "}
                      {!h.active && (
                        <span className="ml-1 rounded bg-slate-200 px-1.5 text-xs dark:bg-slate-800">inactive</span>
                      )}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {h.address}
                      {h.area && ` · ${h.area.name}`} · {h.materials.map((m) => CATEGORY_LABEL[m]).join(", ")}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {h.todaysHours ? `Today ${h.todaysHours}` : "Closed today"} · {h.visits30d} check-ins in 30 days
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setQrFor(qrFor === h.id ? null : h.id)}>
                      <QrCode className="h-4 w-4" /> QR
                    </Button>
                    <Button variant="secondary" onClick={() => setEditing(h)}>
                      <Pencil className="h-4 w-4" /> Edit
                    </Button>
                  </div>
                </div>
                {qrFor === h.id && <QrPanel hub={h} />}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
