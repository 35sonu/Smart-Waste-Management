import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LocateFixed } from "lucide-react";
import { lazy, Suspense, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import type { Address } from "../../lib/pickups";
import { Alert, Button, Field, Spinner } from "../ui";
import type { LatLng } from "./MapPicker";

const MapPicker = lazy(() => import("./MapPicker"));

/** Adds a pickup address: a description for the crew plus a pin on the map (the truck's stop). */
export function AddressForm({ onDone, onCancel }: { onDone: (a: Address) => void; onCancel?: () => void }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState("Home");
  const [line1, setLine1] = useState("");
  const [pin, setPin] = useState<LatLng | null>(null);
  const [locError, setLocError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api<{ address: Address; addresses: Address[] }>("/api/addresses", {
        method: "POST",
        body: { label, line1, ...pin },
      }),
    onSuccess: (r) => {
      qc.setQueryData(["addresses"], r.addresses);
      onDone(r.address);
    },
  });

  const locate = () => {
    if (!navigator.geolocation) return setLocError("This browser can't share its location. Tap the map instead.");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocError(null);
        setPin({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => setLocError("Couldn't get your location. Tap the map instead."),
      { timeout: 10_000 },
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pin) save.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Add address">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field label="Label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} required />
        <Field
          label="Address"
          value={line1}
          onChange={(e) => setLine1(e.target.value)}
          placeholder="House no., street, landmark"
          minLength={5}
          maxLength={200}
          required
        />
      </div>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">Where should the truck stop? Tap the map to place a pin.</p>
          <Button type="button" variant="secondary" onClick={locate}>
            <LocateFixed className="h-4 w-4" /> Use my location
          </Button>
        </div>
        {locError && <Alert tone="info">{locError}</Alert>}
        <Suspense fallback={<Spinner label="Loading map…" />}>
          <MapPicker value={pin} onChange={setPin} />
        </Suspense>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {pin ? `Pin at ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : "No pin yet"}
        </p>
      </div>
      {save.error && <Alert>{save.error.message}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" disabled={!pin || save.isPending}>
          {save.isPending ? "Saving…" : "Save address"}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
