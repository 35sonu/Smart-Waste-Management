import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Copy, HandHeart, Megaphone, Share2, Target, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import MapPicker, { type LatLng } from "../components/schedule/MapPicker";
import { Alert, Button, Card, Field, Spinner } from "../components/ui";
import { api, assetUrl, fieldErrors } from "../lib/api";
import { currentPosition } from "../lib/hubs";
import {
  formatDate,
  METRIC_LABEL,
  newRequestId,
  type Challenge,
  type DumpingReport,
  type Drive,
  type Project,
} from "../lib/rewards";

const Bar = ({ value, max, label }: { value: number; max: number; label: string }) => (
  <div
    className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
    role="progressbar"
    aria-label={label}
    aria-valuenow={value}
    aria-valuemin={0}
    aria-valuemax={max}
  >
    <div className="h-full rounded-full bg-eco-600" style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
  </div>
);

function useRefresh() {
  const qc = useQueryClient();
  return (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
}

function Challenges() {
  const refresh = useRefresh();
  const q = useQuery({
    queryKey: ["challenges"],
    queryFn: () => api<{ challenges: Challenge[] }>("/api/rewards/challenges").then((r) => r.challenges),
  });
  const join = useMutation({
    mutationFn: (id: string) => api(`/api/rewards/challenges/${id}/join`, { method: "POST" }),
    onSuccess: () => refresh("challenges", "rewards", "notifications"),
  });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length)
    return <p className="text-sm text-slate-600 dark:text-slate-400">No challenges are running right now.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {join.error && <Alert>{join.error.message}</Alert>}
      {q.data.map((c) => (
        <li key={c.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium">{c.title}</p>
            <span className="whitespace-nowrap text-sm font-semibold text-eco-700 dark:text-eco-500">+{c.points}</span>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">{c.description}</p>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Goal: {c.target} {METRIC_LABEL[c.metric]} · ends {formatDate(c.endsAt)} · {c.participants} joined
          </p>
          {c.joined ? (
            <div className="mt-3 space-y-1">
              <Bar value={c.progress} max={c.target} label={`${c.title} progress`} />
              <p className="text-xs">{c.completedAt ? "Completed! Points added." : `${c.progress} of ${c.target}`}</p>
            </div>
          ) : (
            <Button className="mt-3" variant="secondary" onClick={() => join.mutate(c.id)} disabled={join.isPending}>
              Join challenge
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Projects() {
  const refresh = useRefresh();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [thanks, setThanks] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["projects"],
    queryFn: () => api<{ projects: Project[] }>("/api/rewards/projects").then((r) => r.projects),
  });
  const donate = useMutation({
    mutationFn: ({ id, points }: { id: string; points: number }) =>
      api<{ donated: number }>(`/api/rewards/projects/${id}/donate`, {
        method: "POST",
        body: { points, requestId: newRequestId() },
      }),
    onSuccess: (r, v) => {
      setThanks(`Thank you! You donated ${r.donated} points.`);
      setAmounts((a) => ({ ...a, [v.id]: "" }));
      refresh("projects", "rewards", "catalog");
    },
  });
  if (q.isLoading) return <Spinner />;
  if (!q.data?.length)
    return <p className="text-sm text-slate-600 dark:text-slate-400">No community projects right now.</p>;
  return (
    <div className="space-y-3">
      {thanks && <Alert tone="success">{thanks}</Alert>}
      {donate.error && <Alert>{donate.error.message}</Alert>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {q.data.map((p) => {
          const done = p.raisedPoints >= p.goalPoints;
          return (
            <li key={p.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <p className="font-medium">
                {p.title}
                {p.isSeed && (
                  <span className="ml-1 text-xs font-normal text-slate-600 dark:text-slate-400">(demo)</span>
                )}
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300">{p.description}</p>
              <div className="mt-3 space-y-1">
                <Bar value={p.raisedPoints} max={p.goalPoints} label={`${p.title} funding`} />
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {p.raisedPoints} of {p.goalPoints} points · {p.donors} donor{p.donors === 1 ? "" : "s"}
                  {p.yours > 0 && ` · you gave ${p.yours}`}
                </p>
              </div>
              {done ? (
                <p className="mt-3 text-sm text-eco-700">Goal reached!</p>
              ) : (
                <form
                  className="mt-3 flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    donate.mutate({ id: p.id, points: Number(amounts[p.id]) });
                  }}
                >
                  <div className="w-28">
                    <Field
                      label="Points"
                      type="number"
                      min={10}
                      step={10}
                      value={amounts[p.id] ?? ""}
                      onChange={(e) => setAmounts({ ...amounts, [p.id]: e.target.value })}
                    />
                  </div>
                  <Button type="submit" disabled={donate.isPending || Number(amounts[p.id] ?? 0) < 10}>
                    Donate
                  </Button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Drives() {
  const refresh = useRefresh();
  const q = useQuery({
    queryKey: ["drives"],
    queryFn: () => api<{ drives: Drive[] }>("/api/community/drives").then((r) => r.drives),
  });
  const toggle = useMutation({
    mutationFn: (d: Drive) => api(`/api/community/drives/${d.id}/join`, { method: d.joined ? "DELETE" : "POST" }),
    onSuccess: () => refresh("drives"),
  });
  if (q.isLoading) return <Spinner />;
  const upcoming = q.data?.filter((d) => d.upcoming) ?? [];
  const past = q.data?.filter((d) => !d.upcoming) ?? [];
  return (
    <div className="space-y-3">
      {toggle.error && <Alert>{toggle.error.message}</Alert>}
      {upcoming.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-400">No upcoming drives. Check back soon.</p>
      )}
      <ul className="space-y-3">
        {upcoming.map((d) => (
          <li
            key={d.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800"
          >
            <div>
              <p className="font-medium">{d.title}</p>
              <p className="text-sm text-slate-600 dark:text-slate-300">{d.description}</p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {formatDate(d.startsAt, true)} · {d.area ?? "Delhi"} · {d.participants} going ·{" "}
                <a
                  className="underline"
                  href={`https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lng}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Directions
                </a>
              </p>
            </div>
            <Button
              variant={d.joined ? "secondary" : "primary"}
              onClick={() => toggle.mutate(d)}
              disabled={toggle.isPending}
            >
              {d.joined ? "Leave" : "I'll be there"}
            </Button>
          </li>
        ))}
      </ul>
      {past.length > 0 && (
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Past drives: {past.map((d) => `${d.title}${d.attended ? " (attended)" : ""}`).join(" · ")}
        </p>
      )}
    </div>
  );
}

function ReportDumping() {
  const refresh = useRefresh();
  const [pin, setPin] = useState<LatLng | null>(null);
  const [description, setDescription] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const mine = useQuery({
    queryKey: ["myReports"],
    queryFn: () => api<{ reports: DumpingReport[] }>("/api/community/reports/mine").then((r) => r.reports),
  });
  const send = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.set("lat", String(pin!.lat));
      form.set("lng", String(pin!.lng));
      form.set("description", description);
      if (photo) form.set("photo", photo);
      return api("/api/community/reports", { method: "POST", body: form });
    },
    onSuccess: () => {
      setDescription("");
      setPhoto(null);
      setPin(null);
      refresh("myReports");
    },
  });
  const useMyLocation = async () => {
    setLocError(null);
    try {
      const p = await currentPosition();
      setPin({ lat: p.lat, lng: p.lng });
    } catch (e) {
      setLocError((e as Error).message);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate();
  };
  const errors = fieldErrors(send.error);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={submit} className="space-y-3">
        {send.isSuccess && (
          <Alert tone="success">Thanks! An admin will review it. You'll get points if it's verified.</Alert>
        )}
        {send.error && !errors.description && <Alert>{send.error.message}</Alert>}
        <div className="h-56 overflow-hidden rounded-xl">
          <MapPicker value={pin} onChange={setPin} />
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Button type="button" variant="secondary" onClick={useMyLocation}>
            Use my location
          </Button>
          <span className="text-slate-600 dark:text-slate-400">
            {pin ? "Location set" : "Tap the map where the waste is"}
          </span>
        </div>
        {locError && <Alert>{locError}</Alert>}
        <Field
          label="What's there?"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={errors.description}
          placeholder="e.g. Construction debris dumped on the footpath"
        />
        <div className="space-y-1">
          <label htmlFor="report-photo" className="block text-sm font-medium">
            Photo (optional)
          </label>
          <input
            id="report-photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            className="text-sm"
          />
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Location data inside the photo is removed before it's stored.
          </p>
        </div>
        <Button type="submit" disabled={!pin || description.trim().length < 10 || send.isPending}>
          <Megaphone className="h-4 w-4" /> {send.isPending ? "Sending…" : "Send report"}
        </Button>
      </form>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Your reports</h3>
        {!mine.data?.length ? (
          <p className="text-sm text-slate-600 dark:text-slate-400">None yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {mine.data.map((r) => (
              <li key={r.id} className="flex gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                {r.photoUrl && <img src={assetUrl(r.photoUrl)} alt="" className="h-14 w-14 rounded-lg object-cover" />}
                <div className="flex-1">
                  <p>{r.description}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {formatDate(r.createdAt)} · {r.area ?? ""}
                  </p>
                </div>
                <span
                  className={`h-fit rounded-full px-2 py-0.5 text-xs capitalize ${r.status === "verified" ? "bg-eco-50 text-eco-700" : r.status === "rejected" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}`}
                >
                  {r.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Invite() {
  const [copied, setCopied] = useState(false);
  const q = useQuery({
    queryKey: ["referrals"],
    queryFn: () =>
      api<{
        code: string;
        link: string;
        pointsPerReferral: number;
        referred: { name: string; joinedAt: string; status: string }[];
      }>("/api/rewards/referrals"),
  });
  if (!q.data) return <Spinner />;
  const { link, code, pointsPerReferral, referred } = q.data;
  const share = async () => {
    const text = `Join me on WasteWise and get your waste sorted and collected. Use my code ${code}.`;
    if (navigator.share) await navigator.share({ title: "WasteWise", text, url: link }).catch(() => undefined);
    else {
      await navigator.clipboard?.writeText(link);
      setCopied(true);
    }
  };
  return (
    <div className="space-y-3 text-sm">
      <p>
        Invite a friend. When they complete their first pickup you get <strong>{pointsPerReferral} points</strong>.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="rounded-lg bg-slate-100 px-3 py-1.5 font-mono dark:bg-slate-800">{link}</code>
        <Button variant="secondary" onClick={share}>
          {"share" in navigator ? <Share2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Share
        </Button>
        {copied && <span className="text-xs text-eco-700">Link copied</span>}
      </div>
      {referred.length > 0 && (
        <ul className="space-y-1">
          {referred.map((r) => (
            <li key={r.name + r.joinedAt}>
              {r.name} joined {formatDate(r.joinedAt)} ·{" "}
              <span className="text-slate-600 dark:text-slate-400">
                {r.status === "rewarded" ? "points earned" : "waiting for first pickup"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const Section = ({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) => (
  <Card>
    <h2 className="mb-3 flex items-center gap-2 font-semibold">
      {icon} {title}
    </h2>
    {children}
  </Card>
);

export default function Community() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Community</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Challenges, projects, clean-up drives and keeping your street clean.
        </p>
      </div>
      <Section icon={<Target className="h-4 w-4" />} title="Challenges">
        <Challenges />
      </Section>
      <Section icon={<HandHeart className="h-4 w-4" />} title="Donate points to a project">
        <Projects />
      </Section>
      <Section icon={<CalendarDays className="h-4 w-4" />} title="Clean-up drives">
        <Drives />
      </Section>
      <Section icon={<Megaphone className="h-4 w-4" />} title="Report illegal dumping">
        <ReportDumping />
      </Section>
      <Section icon={<Users className="h-4 w-4" />} title="Invite friends">
        <Invite />
      </Section>
    </div>
  );
}
