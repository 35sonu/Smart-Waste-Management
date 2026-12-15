import { Camera, ImageUp, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { Alert, Button } from "../ui";

const MAX_BYTES = 5 * 1024 * 1024;

/** Lets the user pick a photo (file, drag-and-drop, phone camera) or take one with a live webcam. */
export function Capture({ onImage, disabled }: { onImage: (file: Blob, name: string) => void; disabled?: boolean }) {
  const [mode, setMode] = useState<"upload" | "camera">("upload");
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const accept = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That isn't an image. Choose a photo.");
    if (file.size > MAX_BYTES) return setError("Photos must be 5 MB or smaller.");
    setError(null);
    onImage(file, file.name);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    accept(e.dataTransfer.files[0]);
  };

  return (
    <div className="space-y-3">
      <div
        className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800"
        role="tablist"
        aria-label="Photo source"
      >
        {(["upload", "camera"] as const).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            onClick={() => setMode(m)}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${mode === m ? "bg-white shadow-sm dark:bg-slate-950" : "text-slate-600 dark:text-slate-400"}`}
          >
            {m === "upload" ? <ImageUp className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
            {m === "upload" ? "Upload photo" : "Use camera"}
          </button>
        ))}
      </div>
      {error && <Alert>{error}</Alert>}
      {mode === "upload" ? (
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${dragging ? "border-eco-600 bg-eco-50 dark:bg-eco-900/20" : "border-slate-300 hover:border-eco-600 dark:border-slate-700"} ${disabled ? "pointer-events-none opacity-60" : ""}`}
        >
          <ImageUp className="h-8 w-8 text-eco-600" />
          <span className="font-medium">Drop a photo here or click to choose</span>
          <span className="text-xs text-slate-600 dark:text-slate-400">
            JPEG, PNG or WebP, up to 5 MB. On a phone this can open the camera.
          </span>
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            aria-label="Choose a photo"
            disabled={disabled}
            onChange={(e) => {
              accept(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      ) : (
        <LiveCamera onCapture={(blob) => onImage(blob, "camera.jpg")} onError={setError} disabled={disabled} />
      )}
    </div>
  );
}

function LiveCamera({
  onCapture,
  onError,
  disabled,
}: {
  onCapture: (b: Blob) => void;
  onError: (m: string) => void;
  disabled?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState<"environment" | "user">("environment");

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setReady(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      onError("This browser can't open the camera. Use 'Upload photo' instead.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) video.current.srcObject = s;
        setReady(true);
      })
      .catch(() => onError("Camera access was blocked. Allow it in your browser, or use 'Upload photo'."));
    return () => {
      cancelled = true;
      stop();
    };
  }, [facing, onError, stop]);

  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    canvas.toBlob((b) => b && onCapture(b), "image/jpeg", 0.9);
  };

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-2xl bg-black">
        <video
          ref={video}
          autoPlay
          playsInline
          muted
          className="aspect-video w-full object-cover"
          aria-label="Camera preview"
        />
        {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-slate-300">Starting camera…</p>}
      </div>
      <div className="flex gap-2">
        <Button onClick={snap} disabled={!ready || disabled}>
          <Camera className="h-4 w-4" /> Take photo
        </Button>
        <Button
          variant="secondary"
          onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          aria-label="Switch camera"
        >
          <RefreshCw className="h-4 w-4" />
        </Button>
        <Button variant="ghost" onClick={stop} aria-label="Turn camera off">
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
