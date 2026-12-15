import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Check, Coins, MapPin, Navigation, Trash2 } from "lucide-react";
import { api, assetUrl } from "../../lib/api";
import {
  CATEGORIES,
  CATEGORY_LABEL,
  GROUP_LABEL,
  GROUP_OF,
  GROUP_STYLE,
  pct,
  type Category,
  type GuideEntry,
  type Scan,
  type ScanResponse,
} from "../../lib/waste";
import { Alert, Button, Card } from "../ui";

const BIN_DOT: Record<string, string> = {
  blue: "bg-blue-600",
  green: "bg-eco-600",
  black: "bg-slate-900 dark:bg-slate-200",
};

export function GroupBadge({ category }: { category: Category }) {
  const g = GROUP_OF[category];
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${GROUP_STYLE[g]}`}>{GROUP_LABEL[g]}</span>;
}

function PointsNote({ points }: { points: ScanResponse["points"] }) {
  if (!points) return null;
  if (points.awarded > 0)
    return (
      <Alert tone="success">
        <span className="flex items-center gap-2">
          <Coins className="h-4 w-4" /> +{points.awarded} points · balance {points.balance}
          {points.levelUp && <strong> · Level up: {points.levelUp.to}!</strong>}
        </span>
      </Alert>
    );
  if (points.reason === "daily_cap")
    return <Alert tone="info">You've reached today's limit for scan points. Scans still help you sort right!</Alert>;
  return null;
}

/** The result of one scan: category, both groupings, per-category bars, guidance and the nearest hub. */
export function Result({
  data,
  guide,
  onReset,
}: {
  data: ScanResponse;
  guide?: Record<Category, GuideEntry>;
  onReset: () => void;
}) {
  const qc = useQueryClient();
  const scan = data.scan;
  const [current, setCurrent] = useState<Scan>(scan);
  const shownFinal = current.finalCategory;
  const entry = guide?.[shownFinal];

  const feedback = useMutation({
    mutationFn: (category: Category) =>
      api<{ scan: Scan }>(`/api/scans/${scan.id}/feedback`, { method: "POST", body: { category } }),
    onSuccess: ({ scan: updated }) => {
      setCurrent(updated);
      qc.invalidateQueries({ queryKey: ["scans"] });
    },
  });
  const sorted = [...CATEGORIES].sort((a, b) => scan.scores[b] - scan.scores[a]);

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start gap-4">
        {scan.imageUrl && (
          <img src={assetUrl(scan.imageUrl)} alt="Scanned item" className="h-32 w-32 rounded-xl object-cover" />
        )}
        <div className="min-w-48 flex-1 space-y-2">
          <p className="text-xs uppercase tracking-wide text-slate-600 dark:text-slate-400">
            {current.correctedCategory ? "You said" : "Looks like"}
          </p>
          <h2 className="text-3xl font-bold">{CATEGORY_LABEL[shownFinal]}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <GroupBadge category={shownFinal} />
            <span className="text-sm text-slate-600 dark:text-slate-400">
              Model confidence {pct(scan.confidence)}
              {current.correctedCategory &&
                current.correctedCategory !== scan.category &&
                ` (model said ${CATEGORY_LABEL[scan.category]})`}
            </span>
          </div>
        </div>
        <Button variant="ghost" onClick={onReset}>
          Scan another
        </Button>
      </div>

      <PointsNote points={data.points} />

      {current.needsConfirmation && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
          <p className="font-medium text-amber-900 dark:text-amber-200">Not sure about this one. What is it?</p>
          <p className="mb-3 text-sm text-amber-800 dark:text-amber-300">Your answer helps retrain the model.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={feedback.isPending} onClick={() => feedback.mutate(scan.category)}>
              <Check className="h-4 w-4" /> Yes, {CATEGORY_LABEL[scan.category].toLowerCase()}
            </Button>
            {CATEGORIES.filter((c) => c !== scan.category).map((c) => (
              <Button key={c} variant="ghost" disabled={feedback.isPending} onClick={() => feedback.mutate(c)}>
                {CATEGORY_LABEL[c]}
              </Button>
            ))}
          </div>
        </div>
      )}
      {!current.needsConfirmation && !current.correctedCategory && (
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600 dark:text-slate-400">Wrong? Correct it</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {CATEGORIES.filter((c) => c !== scan.category).map((c) => (
              <Button key={c} variant="ghost" disabled={feedback.isPending} onClick={() => feedback.mutate(c)}>
                {CATEGORY_LABEL[c]}
              </Button>
            ))}
          </div>
        </details>
      )}
      {feedback.isSuccess && <Alert tone="success">Thanks, saved.</Alert>}
      {feedback.error && <Alert>{feedback.error.message}</Alert>}

      <div>
        <h3 className="text-sm font-semibold">How the model split its guess</h3>
        <p className="mb-2 text-xs text-slate-600 dark:text-slate-400">
          Shares between the six categories. Confidence ({pct(scan.confidence)}) is how sure the model is that the photo
          shows this kind of waste at all.
        </p>
        <ul className="space-y-1.5" aria-label="Score per category">
          {sorted.map((c) => (
            <li key={c} className="grid grid-cols-[5.5rem_1fr_3rem] items-center gap-2 text-sm">
              <span className={c === scan.category ? "font-semibold" : "text-slate-600 dark:text-slate-400"}>
                {CATEGORY_LABEL[c]}
              </span>
              <span className="h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <span
                  className={`block h-full rounded-full ${c === scan.category ? "bg-eco-600" : "bg-slate-400 dark:bg-slate-600"}`}
                  style={{ width: pct(scan.scores[c]) }}
                />
              </span>
              <span className="text-right tabular-nums text-slate-600 dark:text-slate-400">{pct(scan.scores[c])}</span>
            </li>
          ))}
        </ul>
      </div>

      {entry && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <p className="flex items-center gap-2 font-semibold">
              <span className={`h-3 w-3 rounded-full ${BIN_DOT[entry.bin.color] ?? "bg-slate-500"}`} aria-hidden />
              <Trash2 className="h-4 w-4" /> {entry.bin.name}
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {entry.tips.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
          <div className="space-y-2 text-sm">
            <p>
              <span className="font-medium">Examples: </span>
              {entry.examples.join(", ")}
            </p>
            <p className="text-slate-600 dark:text-slate-400">
              <span className="font-medium">Not this bin: </span>
              {entry.avoid.join("; ")}
            </p>
          </div>
        </div>
      )}

      {/* The hub was looked up for the model's category; hide it if the user corrected to another one. */}
      {data.nearestHub && shownFinal === scan.category && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/50">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <MapPin className="h-4 w-4 text-eco-600" /> Nearest hub that accepts{" "}
              {CATEGORY_LABEL[shownFinal].toLowerCase()}
            </p>
            <p className="text-sm">
              {data.nearestHub.name} · {data.nearestHub.distanceKm} km
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">{data.nearestHub.address}</p>
          </div>
          <a href={data.nearestHub.directionsUrl} target="_blank" rel="noreferrer">
            <Button variant="secondary">
              <Navigation className="h-4 w-4" /> Directions
            </Button>
          </a>
        </div>
      )}
    </Card>
  );
}
