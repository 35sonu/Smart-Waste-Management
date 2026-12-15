import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import MapPicker, { type LatLng } from "../components/schedule/MapPicker";
import { Alert, Button, Card, Field, Select, Spinner } from "../components/ui";
import { api, assetUrl, fieldErrors } from "../lib/api";
import { formatDate, METRIC_LABEL, TRIGGER_LABEL, type DumpingReport, type Metric } from "../lib/rewards";

const TABS = ["Reports", "Catalog", "Challenges", "Drives", "Projects", "Coupons", "Point rules"] as const;
type Tab = (typeof TABS)[number];

function useInvalidate() {
  const qc = useQueryClient();
  return (key: string) => qc.invalidateQueries({ queryKey: [key] });
}

/** A datetime-local value for "tomorrow at 9am". */
const tomorrowAt = (h: number) => {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(h, 0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

const FormCard = ({ title, children }: { title: string; children: ReactNode }) => (
  <Card className="p-5">
    <h3 className="mb-3 font-semibold">{title}</h3>
    {children}
  </Card>
);

/* ------------------------------------------------------------------ reports */

function Reports() {
  const inv = useInvalidate();
  const [status, setStatus] = useState<"pending" | "verified" | "rejected">("pending");
  const q = useQuery({
    queryKey: ["adminReports", status],
    queryFn: () => api<{ reports: DumpingReport[] }>(`/api/community/reports?status=${status}`).then((r) => r.reports),
  });
  const review = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "verified" | "rejected" }) =>
      api(`/api/community/reports/${id}/review`, { method: "POST", body: { decision } }),
    onSuccess: () => inv("adminReports"),
  });
  return (
    <div className="space-y-3">
      <div className="w-48">
        <Select label="Show" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="pending">Waiting for review</option>
          <option value="verified">Verified</option>
          <option value="rejected">Rejected</option>
        </Select>
      </div>
      {review.error && <Alert>{review.error.message}</Alert>}
      {q.isLoading && <Spinner />}
      {q.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No reports here.</p>}
      <ul className="space-y-3">
        {q.data?.map((r) => (
          <li key={r.id} className="flex flex-wrap gap-4 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            {r.photoUrl ? (
              <a href={assetUrl(r.photoUrl)} target="_blank" rel="noreferrer">
                <img src={assetUrl(r.photoUrl)} alt="Reported dumping" className="h-24 w-24 rounded-lg object-cover" />
              </a>
            ) : (
              <div className="grid h-24 w-24 place-items-center rounded-lg bg-slate-100 text-xs text-slate-600 dark:text-slate-400 dark:bg-slate-800">
                No photo
              </div>
            )}
            <div className="min-w-0 flex-1 text-sm">
              <p>{r.description}</p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {r.reporter} · {formatDate(r.createdAt, true)} · {r.area ?? "?"} ·{" "}
                <a
                  className="underline"
                  href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=18/${r.lat}/${r.lng}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open map
                </a>
                {r.isSeed && " · demo"}
              </p>
            </div>
            {r.status === "pending" && (
              <div className="flex items-center gap-2">
                <Button onClick={() => review.mutate({ id: r.id, decision: "verified" })} disabled={review.isPending}>
                  <Check className="h-4 w-4" /> Verify
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => review.mutate({ id: r.id, decision: "rejected" })}
                  disabled={review.isPending}
                >
                  <X className="h-4 w-4" /> Reject
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ catalog */

interface AdminItem {
  id: string;
  title: string;
  partner: string;
  description: string;
  kind: "coupon" | "discount" | "eco_store";
  costPoints: number;
  stock: number;
  expiresAt: string | null;
  minLevelId: string | null;
  active: boolean;
  redeemed: number;
  isSeed: boolean;
}

function Catalog() {
  const inv = useInvalidate();
  const items = useQuery({
    queryKey: ["adminCatalog"],
    queryFn: () => api<{ items: AdminItem[] }>("/api/admin/rewards/catalog").then((r) => r.items),
  });
  const levels = useQuery({
    queryKey: ["adminLevels"],
    queryFn: () => api<{ levels: { id: string; name: string }[] }>("/api/admin/rewards/levels").then((r) => r.levels),
  });
  const blank = {
    title: "",
    partner: "",
    description: "",
    kind: "coupon",
    costPoints: "100",
    stock: "50",
    expiresAt: "",
    minLevelId: "",
  };
  const [f, setF] = useState(blank);
  const create = useMutation({
    mutationFn: () =>
      api("/api/admin/rewards/catalog", {
        method: "POST",
        body: {
          ...f,
          costPoints: Number(f.costPoints),
          stock: Number(f.stock),
          expiresAt: f.expiresAt ? new Date(`${f.expiresAt}T23:59:59`).toISOString() : null,
          minLevelId: f.minLevelId || null,
          active: true,
        },
      }),
    onSuccess: () => {
      setF(blank);
      inv("adminCatalog");
    },
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) =>
      api(`/api/admin/rewards/catalog/${id}`, { method: "PATCH", body }),
    onSuccess: () => inv("adminCatalog"),
  });
  const errors = fieldErrors(create.error);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-2">
        {patch.error && <Alert>{patch.error.message}</Alert>}
        {items.isLoading && <Spinner />}
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-600 dark:text-slate-400">
            <tr>
              <th className="py-1 font-medium">Reward</th>
              <th className="py-1 font-medium">Cost</th>
              <th className="py-1 font-medium">Stock</th>
              <th className="py-1 font-medium">Redeemed</th>
              <th className="py-1 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {items.data?.map((i) => (
              <tr key={i.id}>
                <td className="py-2">
                  {i.title}
                  <span className="block text-xs text-slate-600 dark:text-slate-400">
                    {i.partner}
                    {i.expiresAt && ` · until ${formatDate(i.expiresAt)}`}
                    {i.isSeed && " · demo"}
                  </span>
                </td>
                <td className="py-2">{i.costPoints}</td>
                <td className="py-2">
                  <input
                    aria-label={`Stock for ${i.title}`}
                    type="number"
                    min={0}
                    defaultValue={i.stock}
                    className="w-20 rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
                    onBlur={(e) =>
                      Number(e.target.value) !== i.stock &&
                      patch.mutate({ id: i.id, body: { stock: Number(e.target.value) } })
                    }
                  />
                </td>
                <td className="py-2">{i.redeemed}</td>
                <td className="py-2">
                  <Button variant="ghost" onClick={() => patch.mutate({ id: i.id, body: { active: !i.active } })}>
                    {i.active ? "Active" : "Hidden"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <FormCard title="Add a reward">
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          {create.error && Object.keys(errors).length === 0 && <Alert>{create.error.message}</Alert>}
          <Field label="Title" value={f.title} onChange={set("title")} error={errors.title} />
          <Field label="Partner" value={f.partner} onChange={set("partner")} error={errors.partner} />
          <Field label="Description" value={f.description} onChange={set("description")} error={errors.description} />
          <Select label="Kind" value={f.kind} onChange={set("kind")}>
            <option value="coupon">Coupon</option>
            <option value="discount">Discount</option>
            <option value="eco_store">Eco-store item</option>
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Cost (points)"
              type="number"
              value={f.costPoints}
              onChange={set("costPoints")}
              error={errors.costPoints}
            />
            <Field label="Stock" type="number" value={f.stock} onChange={set("stock")} error={errors.stock} />
          </div>
          <Field label="Expires (optional)" type="date" value={f.expiresAt} onChange={set("expiresAt")} />
          <Select label="Minimum level" value={f.minLevelId} onChange={set("minLevelId")}>
            <option value="">Anyone</option>
            {levels.data?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
          <Button type="submit" disabled={create.isPending}>
            Add reward
          </Button>
        </form>
      </FormCard>
    </div>
  );
}

/* ------------------------------------------------------------------ challenges */

interface AdminChallenge {
  id: string;
  title: string;
  metric: Metric;
  target: number;
  points: number;
  startsAt: string;
  endsAt: string;
  active: boolean;
  participants: number;
  completed: number;
  isSeed: boolean;
}

/** Local calendar date, `days` from today (for date inputs). */
const localDate = (days = 0) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};
const blankChallenge = () => ({
  title: "",
  description: "",
  period: "weekly",
  metric: "scans",
  target: "10",
  points: "50",
  startsAt: localDate(),
  endsAt: localDate(7),
});

function Challenges() {
  const inv = useInvalidate();
  const q = useQuery({
    queryKey: ["adminChallenges"],
    queryFn: () => api<{ challenges: AdminChallenge[] }>("/api/admin/rewards/challenges").then((r) => r.challenges),
  });
  const [f, setF] = useState(blankChallenge);
  const set = (k: keyof ReturnType<typeof blankChallenge>) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const create = useMutation({
    mutationFn: () =>
      api("/api/admin/rewards/challenges", {
        method: "POST",
        body: {
          ...f,
          target: Number(f.target),
          points: Number(f.points),
          startsAt: new Date(`${f.startsAt}T00:00:00`).toISOString(),
          endsAt: new Date(`${f.endsAt}T23:59:59`).toISOString(),
          active: true,
        },
      }),
    onSuccess: () => {
      setF(blankChallenge());
      inv("adminChallenges");
    },
  });
  const toggle = useMutation({
    mutationFn: (c: AdminChallenge) =>
      api(`/api/admin/rewards/challenges/${c.id}`, { method: "PATCH", body: { active: !c.active } }),
    onSuccess: () => inv("adminChallenges"),
  });
  const errors = fieldErrors(create.error);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <ul className="space-y-2 text-sm">
        {q.data?.map((c) => (
          <li
            key={c.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
          >
            <div>
              <p className="font-medium">
                {c.title} <span className="font-normal text-slate-600 dark:text-slate-400">+{c.points}</span>
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {c.target} {METRIC_LABEL[c.metric]} · {formatDate(c.startsAt)} – {formatDate(c.endsAt)} ·{" "}
                {c.participants} joined, {c.completed} completed{c.isSeed && " · demo"}
              </p>
            </div>
            <Button variant="ghost" onClick={() => toggle.mutate(c)}>
              {c.active ? "Active" : "Paused"}
            </Button>
          </li>
        ))}
      </ul>
      <FormCard title="New challenge">
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          {create.error && Object.keys(errors).length === 0 && <Alert>{create.error.message}</Alert>}
          <Field label="Title" value={f.title} onChange={set("title")} error={errors.title} />
          <Field label="Description" value={f.description} onChange={set("description")} error={errors.description} />
          <div className="grid grid-cols-2 gap-3">
            <Select label="Measure" value={f.metric} onChange={set("metric")}>
              {Object.entries(METRIC_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
            <Select label="Period" value={f.period} onChange={set("period")}>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </Select>
            <Field label="Target" type="number" value={f.target} onChange={set("target")} error={errors.target} />
            <Field label="Points" type="number" value={f.points} onChange={set("points")} error={errors.points} />
            <Field label="Starts" type="date" value={f.startsAt} onChange={set("startsAt")} />
            <Field label="Ends" type="date" value={f.endsAt} onChange={set("endsAt")} error={errors.endsAt} />
          </div>
          <Button type="submit" disabled={create.isPending}>
            Create challenge
          </Button>
        </form>
      </FormCard>
    </div>
  );
}

/* ------------------------------------------------------------------ drives */

interface AdminDrive {
  id: string;
  title: string;
  startsAt: string;
  area: string | null;
  participants: number;
  upcoming: boolean;
}

function DriveAttendance({ drive }: { drive: AdminDrive }) {
  const inv = useInvalidate();
  const q = useQuery({
    queryKey: ["driveParticipants", drive.id],
    queryFn: () =>
      api<{ participants: { userId: string; displayName: string; attended: boolean }[] }>(
        `/api/community/drives/${drive.id}/participants`,
      ).then((r) => r.participants),
  });
  const [picked, setPicked] = useState<string[]>([]);
  const save = useMutation({
    mutationFn: () =>
      api<{ marked: number; pointsAwarded: number }>(`/api/community/drives/${drive.id}/attendance`, {
        method: "POST",
        body: { userIds: picked },
      }),
    onSuccess: () => {
      setPicked([]);
      inv("driveParticipants");
    },
  });
  if (!q.data) return <Spinner />;
  if (!q.data.length) return <p className="text-xs text-slate-600 dark:text-slate-400">Nobody signed up.</p>;
  return (
    <div className="mt-2 space-y-2">
      {save.data && (
        <Alert tone="success">
          Marked {save.data.marked} attended, {save.data.pointsAwarded} points awarded.
        </Alert>
      )}
      {save.error && <Alert>{save.error.message}</Alert>}
      <ul className="grid gap-1 text-sm sm:grid-cols-2">
        {q.data.map((p) => (
          <li key={p.userId}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={p.attended}
                checked={p.attended || picked.includes(p.userId)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...picked, p.userId] : picked.filter((x) => x !== p.userId))
                }
              />
              {p.displayName} {p.attended && <span className="text-xs text-eco-700">attended</span>}
            </label>
          </li>
        ))}
      </ul>
      {!drive.upcoming && (
        <Button variant="secondary" disabled={!picked.length || save.isPending} onClick={() => save.mutate()}>
          Record attendance
        </Button>
      )}
    </div>
  );
}

function Drives() {
  const inv = useInvalidate();
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["adminDrives"],
    queryFn: () => api<{ drives: AdminDrive[] }>("/api/community/drives").then((r) => r.drives),
  });
  const [f, setF] = useState({ title: "", description: "", startsAt: tomorrowAt(9) });
  const [pin, setPin] = useState<LatLng | null>(null);
  const create = useMutation({
    mutationFn: () =>
      api("/api/community/drives", {
        method: "POST",
        body: { ...f, startsAt: new Date(f.startsAt).toISOString(), ...pin },
      }),
    onSuccess: () => {
      setF({ title: "", description: "", startsAt: tomorrowAt(9) });
      setPin(null);
      inv("adminDrives");
    },
  });
  const errors = fieldErrors(create.error);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <ul className="space-y-2 text-sm">
        {q.data?.map((d) => (
          <li key={d.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{d.title}</p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {formatDate(d.startsAt, true)} · {d.area} · {d.participants} signed up
                </p>
              </div>
              <Button variant="ghost" onClick={() => setOpen(open === d.id ? null : d.id)}>
                {open === d.id ? "Close" : d.upcoming ? "Participants" : "Attendance"}
              </Button>
            </div>
            {open === d.id && <DriveAttendance drive={d} />}
          </li>
        ))}
        {q.data?.length === 0 && <p className="text-slate-600 dark:text-slate-400">No drives yet.</p>}
      </ul>
      <FormCard title="Plan a drive">
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          {create.error && Object.keys(errors).length === 0 && <Alert>{create.error.message}</Alert>}
          <Field
            label="Title"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            error={errors.title}
          />
          <Field
            label="Description"
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
            error={errors.description}
          />
          <Field
            label="Starts"
            type="datetime-local"
            value={f.startsAt}
            onChange={(e) => setF({ ...f, startsAt: e.target.value })}
          />
          <div className="h-44 overflow-hidden rounded-xl">
            <MapPicker value={pin} onChange={setPin} />
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {pin ? "Meeting point set" : "Tap the map for the meeting point"}
          </p>
          <Button type="submit" disabled={!pin || create.isPending}>
            Create drive
          </Button>
        </form>
      </FormCard>
    </div>
  );
}

/* ------------------------------------------------------------------ projects */

interface AdminProject {
  id: string;
  title: string;
  goalPoints: number;
  raisedPoints: number;
  active: boolean;
}

function Projects() {
  const inv = useInvalidate();
  const q = useQuery({
    queryKey: ["adminProjects"],
    queryFn: () => api<{ projects: AdminProject[] }>("/api/admin/rewards/projects").then((r) => r.projects),
  });
  const [f, setF] = useState({ title: "", description: "", goalPoints: "5000" });
  const create = useMutation({
    mutationFn: () =>
      api("/api/admin/rewards/projects", {
        method: "POST",
        body: { ...f, goalPoints: Number(f.goalPoints), active: true },
      }),
    onSuccess: () => {
      setF({ title: "", description: "", goalPoints: "5000" });
      inv("adminProjects");
    },
  });
  const toggle = useMutation({
    mutationFn: (p: AdminProject) =>
      api(`/api/admin/rewards/projects/${p.id}`, { method: "PATCH", body: { active: !p.active } }),
    onSuccess: () => inv("adminProjects"),
  });
  const errors = fieldErrors(create.error);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <ul className="space-y-2 text-sm">
        {q.data?.map((p) => (
          <li
            key={p.id}
            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-800"
          >
            <span>
              {p.title}
              <span className="block text-xs text-slate-600 dark:text-slate-400">
                {p.raisedPoints} / {p.goalPoints} points
              </span>
            </span>
            <Button variant="ghost" onClick={() => toggle.mutate(p)}>
              {p.active ? "Active" : "Hidden"}
            </Button>
          </li>
        ))}
      </ul>
      <FormCard title="New project">
        <form
          className="space-y-3"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          {create.error && Object.keys(errors).length === 0 && <Alert>{create.error.message}</Alert>}
          <Field
            label="Title"
            value={f.title}
            onChange={(e) => setF({ ...f, title: e.target.value })}
            error={errors.title}
          />
          <Field
            label="Description"
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
            error={errors.description}
          />
          <Field
            label="Goal (points)"
            type="number"
            value={f.goalPoints}
            onChange={(e) => setF({ ...f, goalPoints: e.target.value })}
            error={errors.goalPoints}
          />
          <Button type="submit" disabled={create.isPending}>
            Create project
          </Button>
        </form>
      </FormCard>
    </div>
  );
}

/* ------------------------------------------------------------------ coupons */

function Coupons() {
  const inv = useInvalidate();
  const q = useQuery({
    queryKey: ["adminRedemptions"],
    queryFn: () =>
      api<{
        redemptions: {
          id: string;
          couponCode: string;
          costPoints: number;
          status: string;
          createdAt: string;
          user: string;
          reward: string;
        }[];
      }>("/api/admin/rewards/redemptions").then((r) => r.redemptions),
  });
  const set = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "used" | "cancelled" }) =>
      api(`/api/admin/rewards/redemptions/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: () => inv("adminRedemptions"),
  });
  return (
    <div className="space-y-2">
      {set.error && <Alert>{set.error.message}</Alert>}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-600 dark:text-slate-400">
          <tr>
            <th className="py-1 font-medium">Coupon</th>
            <th className="py-1 font-medium">Reward</th>
            <th className="py-1 font-medium">Household</th>
            <th className="py-1 font-medium">Status</th>
            <th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {q.data?.map((r) => (
            <tr key={r.id}>
              <td className="py-2 font-mono text-xs">{r.couponCode}</td>
              <td className="py-2">
                {r.reward} <span className="text-xs text-slate-600 dark:text-slate-400">({r.costPoints})</span>
              </td>
              <td className="py-2">{r.user}</td>
              <td className="py-2 capitalize">{r.status}</td>
              <td className="py-2 text-right">
                {r.status === "issued" && (
                  <span className="flex justify-end gap-1">
                    <Button variant="ghost" onClick={() => set.mutate({ id: r.id, status: "used" })}>
                      Mark used
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        window.confirm(`Cancel ${r.couponCode} and refund ${r.costPoints} points?`) &&
                        set.mutate({ id: r.id, status: "cancelled" })
                      }
                    >
                      Cancel + refund
                    </Button>
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {q.data?.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-400">No coupons issued yet.</p>}
    </div>
  );
}

/* ------------------------------------------------------------------ rules */

interface Rule {
  trigger: string;
  points: number;
  dailyCap: number | null;
  description: string;
  active: boolean;
}

function RuleRow({ rule }: { rule: Rule }) {
  const inv = useInvalidate();
  const [points, setPoints] = useState(String(rule.points));
  const [cap, setCap] = useState(rule.dailyCap === null ? "" : String(rule.dailyCap));
  const save = useMutation({
    mutationFn: (body: object) => api(`/api/admin/rewards/rules/${rule.trigger}`, { method: "PATCH", body }),
    onSuccess: () => inv("adminRules"),
  });
  const dirty = points !== String(rule.points) || cap !== (rule.dailyCap === null ? "" : String(rule.dailyCap));
  const fixed = rule.trigger === "challenge_completed"; // points come from each challenge
  return (
    <tr>
      <td className="py-2">
        {TRIGGER_LABEL[rule.trigger] ?? rule.trigger}
        <span className="block text-xs text-slate-600 dark:text-slate-400">{rule.description}</span>
        {save.error && <span className="block text-xs text-red-600">{save.error.message}</span>}
      </td>
      <td className="py-2">
        <input
          aria-label={`Points for ${rule.trigger}`}
          type="number"
          min={0}
          value={points}
          disabled={fixed}
          onChange={(e) => setPoints(e.target.value)}
          className="w-20 rounded-lg border border-slate-300 px-2 py-1 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950"
        />
      </td>
      <td className="py-2">
        <input
          aria-label={`Daily cap for ${rule.trigger}`}
          type="number"
          min={1}
          placeholder="none"
          value={cap}
          onChange={(e) => setCap(e.target.value)}
          className="w-20 rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950"
        />
      </td>
      <td className="py-2 text-right">
        {dirty && (
          <Button
            onClick={() => save.mutate({ points: Number(points), dailyCap: cap === "" ? null : Number(cap) })}
            disabled={save.isPending}
          >
            Save
          </Button>
        )}
        <Button variant="ghost" onClick={() => save.mutate({ active: !rule.active })}>
          {rule.active ? "On" : "Off"}
        </Button>
      </td>
    </tr>
  );
}

function Rules() {
  const q = useQuery({
    queryKey: ["adminRules"],
    queryFn: () => api<{ rules: Rule[] }>("/api/admin/rewards/rules").then((r) => r.rules),
  });
  const earning = q.data?.filter((r) => !["redemption", "donation", "admin_adjustment"].includes(r.trigger));
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Changes apply to the next action. Points already awarded stay as they are.
      </p>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-600 dark:text-slate-400">
          <tr>
            <th className="py-1 font-medium">Action</th>
            <th className="py-1 font-medium">Points</th>
            <th className="py-1 font-medium">Daily cap</th>
            <th />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {earning?.map((r) => (
            <RuleRow key={`${r.trigger}-${r.points}-${r.dailyCap}-${r.active}`} rule={r} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PANELS: Record<Tab, () => ReactNode> = {
  Reports,
  Catalog,
  Challenges,
  Drives,
  Projects,
  Coupons,
  "Point rules": Rules,
};

export default function AdminRewards() {
  const [tab, setTab] = useState<Tab>("Reports");
  const Panel = PANELS[tab];
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Rewards and community</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Review reports, manage rewards, challenges, drives and point rules.
        </p>
      </div>
      <div className="flex flex-wrap gap-1" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-lg px-3 py-1.5 text-sm ${tab === t ? "bg-eco-700 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}
          >
            {t}
          </button>
        ))}
      </div>
      <Card>
        <Panel />
      </Card>
    </div>
  );
}
