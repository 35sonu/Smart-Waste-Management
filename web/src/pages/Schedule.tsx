import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, MapPin, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { AddressForm } from "../components/schedule/AddressForm";
import { PickupList, ScheduleList } from "../components/schedule/PickupList";
import { SlotPicker } from "../components/schedule/SlotPicker";
import { Alert, Button, Card, Field, Select, Spinner } from "../components/ui";
import { api } from "../lib/api";
import {
  formatDay,
  FREQUENCY_LABEL,
  SLOT_HOURS,
  SLOT_LABEL,
  SLOTS,
  type Address,
  type Frequency,
  type Pickup,
  type Slot,
} from "../lib/pickups";
import { CATEGORIES, CATEGORY_LABEL, type Category } from "../lib/waste";

/** Local "today" as YYYY-MM-DD (the date input works in local time). */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function CategoryPicker({ value, onChange }: { value: Category[]; onChange: (c: Category[]) => void }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">What will you hand over?</legend>
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => {
          const on = value.includes(c);
          return (
            <label
              key={c}
              className={`cursor-pointer rounded-full border px-3 py-1.5 text-sm ${on ? "border-eco-600 bg-eco-50 font-medium dark:bg-eco-900/30" : "border-slate-300 dark:border-slate-700"}`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={() => onChange(on ? value.filter((x) => x !== c) : [...value, c])}
              />
              {CATEGORY_LABEL[c]}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function OneOffForm({ address }: { address: Address }) {
  const qc = useQueryClient();
  const [slot, setSlot] = useState<{ date: string; slot: Slot } | null>(null);
  const [categories, setCategories] = useState<Category[]>(["plastic", "paper"]);
  const [weight, setWeight] = useState("5");
  const [notes, setNotes] = useState("");
  const book = useMutation({
    mutationFn: () =>
      api<{ pickup: Pickup }>("/api/pickups", {
        method: "POST",
        body: { addressId: address.id, ...slot, categories, estWeightKg: Number(weight), notes: notes || undefined },
      }),
    onSuccess: () => {
      setSlot(null);
      setNotes("");
      qc.invalidateQueries({ queryKey: ["pickups"] });
      qc.invalidateQueries({ queryKey: ["slots"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    book.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-5" aria-label="Book a pickup">
      <SlotPicker key={address.id} addressId={address.id} value={slot} onChange={setSlot} />
      <CategoryPicker value={categories} onChange={setCategories} />
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field
          label="Rough weight (kg)"
          type="number"
          min={0.5}
          max={200}
          step={0.5}
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          required
        />
        <Field
          label="Note for the crew (optional)"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={300}
          placeholder="e.g. bags are by the side gate"
        />
      </div>
      {book.error && <Alert>{book.error.message}</Alert>}
      {book.data && (
        <Alert tone="success">
          Booked for {formatDay(book.data.pickup.date, { weekday: "long", day: "numeric", month: "long" })},{" "}
          {SLOT_LABEL[book.data.pickup.slot].toLowerCase()} ({SLOT_HOURS[book.data.pickup.slot]}).
        </Alert>
      )}
      <Button type="submit" disabled={!slot || categories.length === 0 || book.isPending}>
        {book.isPending
          ? "Booking…"
          : slot
            ? `Book ${formatDay(slot.date)}, ${SLOT_LABEL[slot.slot].toLowerCase()}`
            : "Pick a slot"}
      </Button>
    </form>
  );
}

function RecurringForm({ address }: { address: Address }) {
  const qc = useQueryClient();
  const [frequency, setFrequency] = useState<Frequency>("weekly");
  const [slot, setSlot] = useState<Slot>("morning");
  const [startDate, setStartDate] = useState(localToday());
  const [categories, setCategories] = useState<Category[]>(["organic", "plastic", "paper"]);
  const create = useMutation({
    mutationFn: () =>
      api<{ booked: string[]; skippedFull: string[] }>("/api/pickups/schedules", {
        method: "POST",
        body: { addressId: address.id, frequency, slot, startDate, categories },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pickups"] });
      qc.invalidateQueries({ queryKey: ["schedules"] });
      qc.invalidateQueries({ queryKey: ["slots"] });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-5" aria-label="Set up a recurring pickup">
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label="How often" value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
          {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABEL[f]}
            </option>
          ))}
        </Select>
        <Select label="Time slot" value={slot} onChange={(e) => setSlot(e.target.value as Slot)}>
          {SLOTS.map((s) => (
            <option key={s} value={s}>
              {SLOT_LABEL[s]} ({SLOT_HOURS[s]})
            </option>
          ))}
        </Select>
        <Field
          label="First pickup"
          type="date"
          value={startDate}
          min={localToday()}
          onChange={(e) => setStartDate(e.target.value)}
          required
        />
      </div>
      <CategoryPicker value={categories} onChange={setCategories} />
      {create.error && <Alert>{create.error.message}</Alert>}
      {create.data && (
        <Alert tone={create.data.skippedFull.length ? "info" : "success"}>
          Set up. Booked {create.data.booked.length} pickup(s) for the next 4 weeks
          {create.data.booked.length > 0 && `: ${create.data.booked.map((d) => formatDay(d)).join(", ")}`}. More are
          added automatically.
          {create.data.skippedFull.length > 0 &&
            ` These dates were full, so please book them separately: ${create.data.skippedFull.map((d) => formatDay(d)).join(", ")}.`}
        </Alert>
      )}
      <Button type="submit" disabled={categories.length === 0 || create.isPending}>
        {create.isPending ? "Setting up…" : "Start recurring pickup"}
      </Button>
    </form>
  );
}

export default function Schedule() {
  const addresses = useQuery({
    queryKey: ["addresses"],
    queryFn: () => api<{ addresses: Address[] }>("/api/addresses").then((r) => r.addresses),
  });
  const [addressId, setAddressId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<"once" | "recurring">("once");

  if (addresses.isPending) return <Spinner />;
  if (addresses.error) return <Alert>{addresses.error.message}</Alert>;
  const list = addresses.data;
  const address = list.find((a) => a.id === addressId) ?? list.find((a) => a.isDefault) ?? list[0];

  return (
    <div className="space-y-10">
      <div className="space-y-1">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <CalendarPlus className="h-6 w-6 text-eco-600" /> Schedule a pickup
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Choose a slot for a one-off collection, or set up a recurring one.
        </p>
      </div>

      {list.length === 0 || adding ? (
        <Card className="space-y-4">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <MapPin className="h-5 w-5" /> {list.length === 0 ? "First, add your pickup address" : "Add an address"}
          </h2>
          <AddressForm
            onDone={(a) => {
              setAddressId(a.id);
              setAdding(false);
            }}
            onCancel={list.length ? () => setAdding(false) : undefined}
          />
        </Card>
      ) : (
        <Card className="space-y-6">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1">
              <Select label="Pickup address" value={address.id} onChange={(e) => setAddressId(e.target.value)}>
                {list.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}: {a.line1} ({a.area.name})
                  </option>
                ))}
              </Select>
            </div>
            <Button variant="secondary" onClick={() => setAdding(true)} disabled={list.length >= 5}>
              <Plus className="h-4 w-4" /> Add address
            </Button>
          </div>
          <div
            className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
            role="tablist"
            aria-label="Booking type"
          >
            {(["once", "recurring"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium ${mode === m ? "bg-white shadow-sm dark:bg-slate-950" : "text-slate-600 dark:text-slate-400"}`}
              >
                {m === "once" ? "One-off" : "Recurring"}
              </button>
            ))}
          </div>
          {mode === "once" ? <OneOffForm address={address} /> : <RecurringForm address={address} />}
        </Card>
      )}

      <ScheduleList />
      <PickupList />
    </div>
  );
}
