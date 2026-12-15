import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, Flame, Gift, Leaf, Lock, ScrollText, Sparkles, Ticket, Trophy } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { Alert, Button, Card, Spinner } from "../components/ui";
import { api } from "../lib/api";
import {
  formatDate,
  newRequestId,
  TRIGGER_LABEL,
  type CatalogItem,
  type Certificate,
  type LedgerEntry,
  type Redemption,
  type RewardsSummary,
} from "../lib/rewards";

const BLOCKED: Record<NonNullable<CatalogItem["blockedBy"]>, string> = {
  level: "Needs a higher level",
  stock: "Out of stock",
  points: "Not enough points",
};

function Stat({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <Card className="p-5">
      <p className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-slate-600 dark:text-slate-400">
        {icon} {label}
      </p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {sub && <p className="text-xs text-slate-600 dark:text-slate-400">{sub}</p>}
    </Card>
  );
}

function LevelCard({ s }: { s: RewardsSummary }) {
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          <Trophy className="mr-1 inline h-4 w-4 text-amber-500" />
          {s.level.name}
        </h2>
        <span className="text-sm text-slate-600 dark:text-slate-400">{s.earned} points earned in total</span>
      </div>
      {s.nextLevel ? (
        <>
          <div
            className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
            role="progressbar"
            aria-label={`Progress to ${s.nextLevel.name}`}
            aria-valuenow={s.nextLevel.progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="h-full rounded-full bg-eco-600" style={{ width: `${s.nextLevel.progressPct}%` }} />
          </div>
          <p className="mt-2 text-sm">
            <strong>{s.nextLevel.pointsToGo}</strong> more points to <strong>{s.nextLevel.name}</strong>
            <span className="text-slate-600 dark:text-slate-400"> — unlocks {s.nextLevel.benefits.join(", ")}</span>
          </p>
        </>
      ) : (
        <p className="mt-2 text-sm text-eco-700">You've reached the top level.</p>
      )}
      <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">
        Your benefits: {s.level.benefits.join(" · ")}. Spending points never lowers your level.
      </p>
    </Card>
  );
}

function Badges({ s }: { s: RewardsSummary }) {
  return (
    <Card>
      <h2 className="mb-3 font-semibold">
        <Award className="mr-1 inline h-4 w-4" /> Badges
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {s.badges.map((b) => (
          <li
            key={b.code}
            className={`rounded-xl border p-3 ${b.earnedAt ? "border-eco-100 bg-eco-50 dark:border-eco-900 dark:bg-eco-900/20" : "border-dashed border-slate-300 dark:border-slate-700"}`}
          >
            <p className="flex items-center gap-1.5 font-medium">
              {b.earnedAt ? <Sparkles className="h-4 w-4 text-eco-600" /> : <Lock className="h-4 w-4 text-slate-400" />}
              {b.name}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">{b.description}</p>
            <p className="mt-1 text-xs">
              {b.earnedAt ? `Earned ${formatDate(b.earnedAt)}` : `${b.progress.current} / ${b.progress.target}`}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Catalog() {
  const qc = useQueryClient();
  const [last, setLast] = useState<Redemption | null>(null);
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api<{ balance: number; items: CatalogItem[] }>("/api/rewards/catalog"),
  });
  const redeem = useMutation({
    mutationFn: (item: CatalogItem) =>
      api<{ redemption: Redemption; balance: number }>(`/api/rewards/catalog/${item.id}/redeem`, {
        method: "POST",
        body: { requestId: newRequestId() },
      }),
    onSuccess: (r) => {
      setLast(r.redemption);
      qc.invalidateQueries({ queryKey: ["catalog"] });
      qc.invalidateQueries({ queryKey: ["rewards"] });
      qc.invalidateQueries({ queryKey: ["redemptions"] });
    },
  });
  const confirmRedeem = (item: CatalogItem) => {
    if (window.confirm(`Redeem "${item.title}" for ${item.costPoints} points?`)) redeem.mutate(item);
  };

  if (catalog.isLoading) return <Spinner />;
  if (catalog.error) return <Alert>{catalog.error.message}</Alert>;
  return (
    <div className="space-y-3">
      {last && (
        <Alert tone="success">
          Redeemed <strong>{last.reward.title}</strong>. Your coupon code is{" "}
          <code className="font-mono font-bold">{last.couponCode}</code> (also saved under "Your coupons").
        </Alert>
      )}
      {redeem.error && <Alert>{redeem.error.message}</Alert>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {catalog.data!.items.map((i) => (
          <li key={i.id} className="flex flex-col rounded-xl border border-slate-200 p-4 dark:border-slate-800">
            <p className="font-medium">{i.title}</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {i.partner}
              {i.isSeed && " · demo offer"}
            </p>
            <p className="mt-1 flex-1 text-sm">{i.description}</p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">
              {i.stock} left
              {i.expiresAt && ` · until ${formatDate(i.expiresAt)}`}
              {i.minLevel && ` · ${i.minLevel} and above`}
            </p>
            <div className="mt-3 flex items-center justify-between">
              <span className="font-semibold">{i.costPoints} pts</span>
              <Button
                onClick={() => confirmRedeem(i)}
                disabled={!i.canRedeem || redeem.isPending}
                variant={i.canRedeem ? "primary" : "secondary"}
              >
                {i.canRedeem ? "Redeem" : BLOCKED[i.blockedBy!]}
                <span className="sr-only">: {i.title}</span>
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {catalog.data!.items.length === 0 && (
        <p className="text-sm text-slate-600 dark:text-slate-400">No rewards are available right now.</p>
      )}
    </div>
  );
}

function Coupons() {
  const q = useQuery({
    queryKey: ["redemptions"],
    queryFn: () => api<{ redemptions: Redemption[] }>("/api/rewards/redemptions").then((r) => r.redemptions),
  });
  if (!q.data?.length)
    return <p className="text-sm text-slate-600 dark:text-slate-400">You haven't redeemed anything yet.</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
      {q.data.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>
            {r.reward.title} <span className="text-slate-600 dark:text-slate-400">· {r.reward.partner}</span>
          </span>
          <span className="flex items-center gap-2">
            <code className="font-mono">{r.couponCode}</code>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs capitalize dark:bg-slate-800">
              {r.status}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Certificates() {
  const q = useQuery({
    queryKey: ["certificates"],
    queryFn: () => api<{ certificates: Certificate[] }>("/api/rewards/certificates").then((r) => r.certificates),
  });
  if (!q.data?.length)
    return <p className="text-sm text-slate-600 dark:text-slate-400">Earn a badge or reach a new level to get one.</p>;
  return (
    <ul className="space-y-2 text-sm">
      {q.data.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {c.title} <span className="text-slate-600 dark:text-slate-400">· {formatDate(c.issuedAt)}</span>
          </span>
          <Link to={`/certificates/${c.verificationId}`} className="text-eco-700 underline dark:text-eco-500">
            View and print
          </Link>
        </li>
      ))}
    </ul>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ["ledger", page],
    queryFn: () =>
      api<{ entries: LedgerEntry[]; total: number; pageSize: number }>(`/api/rewards/ledger?page=${page}&pageSize=10`),
  });
  if (!q.data) return <Spinner />;
  const pages = Math.max(1, Math.ceil(q.data.total / q.data.pageSize));
  return (
    <>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-slate-600 dark:text-slate-400">
          <tr>
            <th className="py-1 font-medium">Date</th>
            <th className="py-1 font-medium">What</th>
            <th className="py-1 text-right font-medium">Points</th>
            <th className="py-1 text-right font-medium">Balance</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {q.data.entries.map((e) => (
            <tr key={e.id}>
              <td className="py-1.5 text-slate-600 dark:text-slate-400">{formatDate(e.createdAt)}</td>
              <td className="py-1.5">
                {TRIGGER_LABEL[e.trigger] ?? e.trigger}
                {e.note && <span className="text-slate-600 dark:text-slate-400"> · {e.note}</span>}
              </td>
              <td
                className={`py-1.5 text-right font-medium ${e.delta > 0 ? "text-eco-700 dark:text-eco-500" : "text-red-600"}`}
              >
                {e.delta > 0 ? `+${e.delta}` : e.delta}
              </td>
              <td className="py-1.5 text-right text-slate-600 dark:text-slate-400">{e.balanceAfter}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {q.data.entries.length === 0 && <p className="py-2 text-sm text-slate-600 dark:text-slate-400">No points yet.</p>}
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <Button variant="ghost" disabled={page === 1} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button variant="ghost" disabled={page === pages} onClick={() => setPage(page + 1)}>
            Older
          </Button>
        </div>
      )}
    </>
  );
}

export default function Rewards() {
  const q = useQuery({ queryKey: ["rewards"], queryFn: () => api<RewardsSummary>("/api/rewards/me") });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <Alert>{q.error.message}</Alert>;
  const s = q.data!;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Rewards</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Every point comes from something you did. Nothing here is made up.
          </p>
        </div>
        <Link to="/leaderboard" className="text-sm text-eco-700 underline dark:text-eco-500">
          See the leaderboard
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={<Gift className="h-3.5 w-3.5" />} label="Balance" value={`${s.balance} pts`} />
        <Stat
          icon={<Flame className="h-3.5 w-3.5" />}
          label="Streak"
          value={`${s.streakDays} day${s.streakDays === 1 ? "" : "s"}`}
          sub="Scan, check in or complete a pickup each day"
        />
        <Stat
          icon={<Leaf className="h-3.5 w-3.5" />}
          label="Recycled"
          value={`${s.impact.kgDiverted} kg`}
          sub="From completed pickups"
        />
        <Stat
          icon={<Leaf className="h-3.5 w-3.5" />}
          label="CO₂e avoided"
          value={`${s.impact.co2eAvoidedKg} kg`}
          sub="Estimate"
        />
      </div>
      <LevelCard s={s} />
      <Badges s={s} />
      <Card>
        <h2 className="mb-3 font-semibold">
          <Ticket className="mr-1 inline h-4 w-4" /> Redeem points
        </h2>
        <Catalog />
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Your coupons</h2>
          <Coupons />
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">
            <ScrollText className="mr-1 inline h-4 w-4" /> Certificates
          </h2>
          <Certificates />
        </Card>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">Points history</h2>
          <History />
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">How to earn</h2>
          <ul className="space-y-1.5 text-sm">
            {s.howToEarn.map((r) => (
              <li key={r.trigger} className="flex justify-between gap-3">
                <span>{r.description}</span>
                <span className="whitespace-nowrap font-medium text-eco-700 dark:text-eco-500">+{r.points}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate-600 dark:text-slate-400">{s.impact.note}</p>
        </Card>
      </div>
    </div>
  );
}
