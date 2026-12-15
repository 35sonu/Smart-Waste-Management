import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Repeat, X } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api";
import {
  formatDay,
  FREQUENCY_LABEL,
  SLOT_HOURS,
  SLOT_LABEL,
  STATUS_LABEL,
  STATUS_STYLE,
  type Pickup,
  type Schedule,
  type Slot,
} from "../../lib/pickups";
import { CATEGORY_LABEL } from "../../lib/waste";
import { Alert, Button, Card, Spinner } from "../ui";
import { SlotPicker } from "./SlotPicker";

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["pickups"] });
    qc.invalidateQueries({ queryKey: ["slots"] });
    qc.invalidateQueries({ queryKey: ["schedules"] });
  };
}

function PickupRow({ p }: { p: Pickup }) {
  const invalidate = useInvalidate();
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState<{ date: string; slot: Slot } | null>(null);
  const cancel = useMutation({
    mutationFn: () => api(`/api/pickups/${p.id}/cancel`, { method: "POST" }),
    onSuccess: invalidate,
  });
  const move = useMutation({
    mutationFn: () => api(`/api/pickups/${p.id}/reschedule`, { method: "POST", body: target }),
    onSuccess: () => {
      setMoving(false);
      invalidate();
    },
  });
  const error = cancel.error ?? move.error;

  return (
    <li>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="font-semibold">
              {formatDay(p.date, { weekday: "long", day: "numeric", month: "long" })} · {SLOT_LABEL[p.slot]}{" "}
              <span className="font-normal text-slate-600 dark:text-slate-400">({SLOT_HOURS[p.slot]})</span>
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {p.address.label}: {p.address.line1}
            </p>
            <p className="text-sm">
              {p.categories.map((c) => CATEGORY_LABEL[c]).join(", ")} · ~{p.actualWeightKg ?? p.estWeightKg} kg
              {p.notes && <span className="text-slate-600 dark:text-slate-400"> · “{p.notes}”</span>}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[p.status]}`}>
                {STATUS_LABEL[p.status]}
              </span>
              {p.scheduleId && (
                <span className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-400">
                  <Repeat className="h-3 w-3" /> recurring
                </span>
              )}
              {p.sortingVerified && (
                <span className="text-xs text-eco-700 dark:text-eco-500">Sorting verified by the crew</span>
              )}
              {p.isSeed && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                  sample data
                </span>
              )}
            </div>
          </div>
          {(p.canCancel || p.canReschedule) && (
            <div className="flex gap-2">
              {p.canReschedule && (
                <Button variant="secondary" onClick={() => setMoving((m) => !m)}>
                  <CalendarClock className="h-4 w-4" /> {moving ? "Keep this time" : "Reschedule"}
                </Button>
              )}
              {p.canCancel && (
                <Button
                  variant="ghost"
                  disabled={cancel.isPending}
                  onClick={() => confirm("Cancel this pickup?") && cancel.mutate()}
                >
                  <X className="h-4 w-4" /> Cancel
                </Button>
              )}
            </div>
          )}
        </div>
        {moving && (
          <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
            <SlotPicker addressId={p.address.id} value={target} onChange={setTarget} />
            <Button disabled={!target || move.isPending} onClick={() => move.mutate()}>
              {move.isPending
                ? "Moving…"
                : target
                  ? `Move to ${formatDay(target.date)}, ${SLOT_LABEL[target.slot].toLowerCase()}`
                  : "Pick a new slot"}
            </Button>
          </div>
        )}
        {error && <Alert>{error.message}</Alert>}
      </Card>
    </li>
  );
}

/** Upcoming or past pickups for the signed-in household. */
export function PickupList() {
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["pickups", when, page],
    queryFn: () =>
      api<{ pickups: Pickup[]; total: number; pageSize: number }>(`/api/pickups?when=${when}&page=${page}&pageSize=10`),
    placeholderData: keepPreviousData,
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <section className="space-y-4" aria-labelledby="pickups-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="pickups-title" className="text-xl font-bold">
          Your pickups
        </h2>
        <div
          className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
          role="tablist"
          aria-label="Which pickups"
        >
          {(["upcoming", "past"] as const).map((w) => (
            <button
              key={w}
              role="tab"
              aria-selected={when === w}
              onClick={() => {
                setWhen(w);
                setPage(1);
              }}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${when === w ? "bg-white shadow-sm dark:bg-slate-950" : "text-slate-600 dark:text-slate-400"}`}
            >
              {w === "upcoming" ? "Upcoming" : "History"}
            </button>
          ))}
        </div>
      </div>
      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <Alert>{list.error.message}</Alert>
      ) : list.data.pickups.length === 0 ? (
        <Alert tone="info">
          {when === "upcoming" ? "No upcoming pickups. Book one above." : "No past pickups yet."}
        </Alert>
      ) : (
        <ul className="space-y-3">
          {list.data.pickups.map((p) => (
            <PickupRow key={p.id} p={p} />
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <span>
            Page {page} of {pages}
          </span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      )}
    </section>
  );
}

/** Active recurring pickups with a stop button. */
export function ScheduleList() {
  const invalidate = useInvalidate();
  const list = useQuery({
    queryKey: ["schedules"],
    queryFn: () => api<{ schedules: Schedule[] }>("/api/pickups/schedules").then((r) => r.schedules),
  });
  const stop = useMutation({
    mutationFn: (id: string) => api<{ cancelledPickups: number }>(`/api/pickups/schedules/${id}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });
  if (!list.data?.length) return null;
  return (
    <section className="space-y-3" aria-labelledby="schedules-title">
      <h2 id="schedules-title" className="flex items-center gap-2 text-xl font-bold">
        <Repeat className="h-5 w-5" /> Recurring pickups
      </h2>
      {stop.data && <Alert tone="success">Stopped. {stop.data.cancelledPickups} upcoming pickup(s) cancelled.</Alert>}
      {stop.error && <Alert>{stop.error.message}</Alert>}
      <ul className="grid gap-3 md:grid-cols-2">
        {list.data.map((s) => (
          <li key={s.id}>
            <Card className="flex items-start justify-between gap-3 p-4">
              <div className="space-y-1 text-sm">
                <p className="font-semibold">
                  {FREQUENCY_LABEL[s.frequency]}, {SLOT_LABEL[s.slot].toLowerCase()}
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  {s.address.label} · {s.categories.map((c) => CATEGORY_LABEL[c]).join(", ")}
                </p>
                <p>Next: {s.nextDate ? formatDay(s.nextDate) : "none booked yet"}</p>
              </div>
              <Button
                variant="ghost"
                disabled={stop.isPending}
                onClick={() =>
                  confirm("Stop this recurring pickup and cancel its upcoming pickups?") && stop.mutate(s.id)
                }
              >
                Stop
              </Button>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
