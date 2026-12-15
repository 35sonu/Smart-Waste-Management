import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Info, ScanSearch } from "lucide-react";
import { useEffect, useState } from "react";
import { Capture } from "../components/sorting/Capture";
import { History } from "../components/sorting/History";
import { Result } from "../components/sorting/Result";
import { Alert, Button, Card } from "../components/ui";
import { api } from "../lib/api";
import { pct, type Category, type GuideEntry, type ModelInfo, type ScanResponse } from "../lib/waste";

/** Browser location for the nearest-hub lookup; resolves to null if denied or slow (never blocks a scan). */
function getLocation(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 300_000 },
    );
  });
}

function ModelBanner() {
  const model = useQuery({
    queryKey: ["scan-model"],
    queryFn: () => api<ModelInfo>("/api/scans/model"),
    staleTime: 300_000,
  });
  if (!model.data) return null;
  if (model.data.fallback)
    return (
      <Alert tone="info">
        <span className="flex gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Using a general image model (MobileNetV2 on ImageNet) that hasn't been trained on waste photos yet, so treat
            results as a best guess. When it isn't sure, it will ask you.
          </span>
        </span>
      </Alert>
    );
  return (
    <p className="text-xs text-slate-600 dark:text-slate-400">
      Model {model.data.model_version}
      {model.data.test_accuracy != null && ` · ${pct(model.data.test_accuracy)} accurate on held-out test photos`}
    </p>
  );
}

export default function Sort() {
  const qc = useQueryClient();
  const [photo, setPhoto] = useState<{ blob: Blob; name: string; url: string } | null>(null);
  const [useLocation, setUseLocation] = useState(true);
  const guide = useQuery({
    queryKey: ["sorting-guide"],
    queryFn: () => api<{ guide: Record<Category, GuideEntry> }>("/api/scans/guide").then((r) => r.guide),
    staleTime: 600_000,
  });

  // Free the preview's object URL when the photo changes or the page closes.
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  const scan = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append("image", photo!.blob, photo!.name);
      const loc = useLocation ? await getLocation() : null;
      if (loc) {
        form.append("lat", String(loc.lat));
        form.append("lng", String(loc.lng));
      }
      return api<ScanResponse>("/api/scans", { method: "POST", body: form });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["scans"] });
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });

  const reset = () => {
    setPhoto(null);
    scan.reset();
  };

  return (
    <div className="space-y-10">
      <div className="space-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ScanSearch className="h-6 w-6 text-eco-600" /> Sorting Assistant
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Photograph an item to see which bin it goes in, how to prepare it, and where to drop it off.
        </p>
        <ModelBanner />
      </div>

      {scan.data ? (
        <Result key={scan.data.scan.id} data={scan.data} guide={guide.data} onReset={reset} />
      ) : (
        <Card className="space-y-4">
          {photo ? (
            <div className="space-y-4">
              <img src={photo.url} alt="Selected item" className="max-h-80 rounded-xl object-contain" />
              {scan.error && <Alert>{scan.error.message}</Alert>}
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={useLocation}
                  onChange={(e) => setUseLocation(e.target.checked)}
                  className="accent-eco-600"
                />
                Use my location to find the nearest recycling hub
              </label>
              <div className="flex gap-2">
                <Button onClick={() => scan.mutate()} disabled={scan.isPending}>
                  {scan.isPending ? "Analysing…" : "Scan item"}
                </Button>
                <Button variant="secondary" onClick={reset} disabled={scan.isPending}>
                  Choose another
                </Button>
              </div>
            </div>
          ) : (
            <Capture onImage={(blob, name) => setPhoto({ blob, name, url: URL.createObjectURL(blob) })} />
          )}
        </Card>
      )}

      <History />
    </div>
  );
}
