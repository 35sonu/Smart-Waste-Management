import { useMutation, useQuery } from "@tanstack/react-query";
import { QrCode } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { Alert, Button, Card, Spinner } from "../components/ui";
import { api } from "../lib/api";
import type { CheckInResponse, Hub } from "../lib/hubs";

/** Landing page of a hub's QR poster: /hubs/check-in?hub=<id>&code=<secret>. */
export default function HubCheckIn() {
  const [params] = useSearchParams();
  const hubId = params.get("hub") ?? "";
  const code = params.get("code") ?? "";
  const hubs = useQuery({
    queryKey: ["hubs", ""],
    queryFn: () => api<{ hubs: Hub[] }>("/api/hubs").then((r) => r.hubs),
  });
  const hub = hubs.data?.find((h) => h.id === hubId);
  // Explicit button, not automatic: opening the link twice must not look like an error.
  const check = useMutation({
    mutationFn: () => api<CheckInResponse>(`/api/hubs/${hubId}/check-in`, { method: "POST", body: { code } }),
  });

  if (hubs.isPending) return <Spinner />;
  if (!hubId || !code || !hub) return <Alert>This QR link isn't valid. Ask hub staff for a current poster.</Alert>;

  return (
    <Card className="mx-auto max-w-md space-y-4 text-center">
      <QrCode className="mx-auto h-10 w-10 text-eco-600" />
      <h1 className="text-xl font-bold">{hub.name}</h1>
      <p className="text-sm text-slate-600 dark:text-slate-400">{hub.address}</p>
      {check.data ? (
        <Alert tone="success">
          Checked in.{" "}
          {check.data.points.awarded > 0
            ? `+${check.data.points.awarded} points (balance ${check.data.points.balance}).`
            : "You've reached today's limit for hub points."}
        </Alert>
      ) : (
        <Button onClick={() => check.mutate()} disabled={check.isPending}>
          {check.isPending ? "Checking in…" : "Check in at this hub"}
        </Button>
      )}
      {check.error && <Alert>{check.error.message}</Alert>}
      <Link to="/hubs" className="block text-sm text-eco-700 hover:underline dark:text-eco-500">
        See all hubs
      </Link>
    </Card>
  );
}
