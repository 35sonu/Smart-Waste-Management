import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/api";
import { formatDay, SLOT_HOURS, SLOT_LABEL, type Slot, type SlotsResponse } from "../../lib/pickups";
import { Alert, Button, Spinner } from "../ui";

const PAGE = 7;

/** Date strip plus the three slots of the chosen day, with places left in the address's area. */
export function SlotPicker({
  addressId,
  value,
  onChange,
}: {
  addressId: string;
  value: { date: string; slot: Slot } | null;
  onChange: (v: { date: string; slot: Slot }) => void;
}) {
  const slots = useQuery({
    queryKey: ["slots", addressId],
    queryFn: () => api<SlotsResponse>(`/api/pickups/slots?addressId=${addressId}`),
  });
  const [page, setPage] = useState(0);
  const [day, setDay] = useState<string | null>(value?.date ?? null);

  if (slots.isPending) return <Spinner label="Loading slots…" />;
  if (slots.error) return <Alert>{slots.error.message}</Alert>;
  const { days, area, cutoffHours } = slots.data;
  const bookable = (d: SlotsResponse["days"][number]) =>
    d.slots.some((s) => s.open && s.remaining > 0 && !s.bookedByYou);
  const selected = days.find((d) => d.date === day) ?? days.find(bookable) ?? days[0];
  const visible = days.slice(page * PAGE, page * PAGE + PAGE);
  const pages = Math.ceil(days.length / PAGE);

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600 dark:text-slate-400">
        {area} area · bookings close {cutoffHours} hours before each slot
      </p>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          aria-label="Earlier dates"
          disabled={page === 0}
          onClick={() => setPage((p) => p - 1)}
          className="px-2"
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <div className="grid flex-1 grid-cols-7 gap-1" role="listbox" aria-label="Pickup date">
          {visible.map((d) => {
            const [wd, ...rest] = formatDay(d.date).split(" ");
            const isSel = d.date === selected.date;
            const ok = bookable(d);
            return (
              <button
                type="button"
                key={d.date}
                role="option"
                aria-selected={isSel}
                onClick={() => setDay(d.date)}
                className={`rounded-xl border px-1 py-2 text-center text-xs ${isSel ? "border-eco-600 bg-eco-50 dark:bg-eco-900/30" : "border-slate-200 dark:border-slate-800"} ${ok ? "" : "border-dashed text-slate-500 dark:text-slate-400"}`}
              >
                <span aria-hidden className="block font-semibold">
                  {wd.replace(",", "")}
                </span>
                <span aria-hidden className="block">
                  {rest.join(" ")}
                </span>
                <span className="sr-only">{formatDay(d.date, { weekday: "long", day: "numeric", month: "long" })}</span>
              </button>
            );
          })}
        </div>
        <Button
          type="button"
          variant="ghost"
          aria-label="Later dates"
          disabled={page >= pages - 1}
          onClick={() => setPage((p) => p + 1)}
          className="px-2"
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Time slot">
        {selected.slots.map((s) => {
          const disabled = !s.open || s.remaining === 0 || s.bookedByYou;
          const checked = value?.date === selected.date && value.slot === s.slot;
          const note = s.bookedByYou
            ? "Already booked"
            : !s.open
              ? "Closed"
              : s.remaining === 0
                ? "Full"
                : `${s.remaining} places left`;
          return (
            <button
              type="button"
              key={s.slot}
              role="radio"
              aria-checked={checked}
              disabled={disabled}
              onClick={() => onChange({ date: selected.date, slot: s.slot })}
              className={`rounded-xl border p-3 text-left disabled:cursor-not-allowed disabled:opacity-50 ${checked ? "border-eco-600 bg-eco-50 ring-2 ring-eco-600/30 dark:bg-eco-900/30" : "border-slate-200 hover:border-eco-600 dark:border-slate-800"}`}
            >
              <span className="block font-semibold">{SLOT_LABEL[s.slot]}</span>
              <span className="block text-xs text-slate-600 dark:text-slate-400">{SLOT_HOURS[s.slot]}</span>
              <span
                className={`mt-1 block text-xs ${s.remaining > 0 && s.remaining <= 5 && s.open ? "text-amber-700 dark:text-amber-400" : "text-slate-600 dark:text-slate-400"}`}
              >
                {note}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
