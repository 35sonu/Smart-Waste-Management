import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, Leaf } from "lucide-react";
import { apiGet } from "../lib/api";

interface Health {
  status: string;
  db: string;
  classifier: { status: string };
  routeOptimizer: { status: string };
}

function Row({ name, status }: { name: string; status: string }) {
  const ok = status === "ok";
  return (
    <li className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
      <span className="font-medium">{name}</span>
      <span className={`flex items-center gap-1.5 text-sm ${ok ? "text-eco-700 dark:text-eco-500" : "text-red-600"}`}>
        {ok ? <CheckCircle2 className="h-4 w-4" /> : <CircleAlert className="h-4 w-4" />} {status}
      </span>
    </li>
  );
}

/** Phase 2 placeholder: shows that the web app can reach the gateway and its dependencies. */
export default function Status() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["health"],
    queryFn: () => apiGet<Health>("/health"),
    refetchInterval: 10_000,
  });

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-8 flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-eco-600 text-white">
          <Leaf className="h-6 w-6" />
        </span>
        <div>
          <h1 className="text-2xl font-bold">WasteWise</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">System status</p>
        </div>
      </div>
      {isLoading && <p className="text-slate-600 dark:text-slate-400">Checking services…</p>}
      {error && <p className="text-red-600">Gateway unreachable: {(error as Error).message}</p>}
      {data && (
        <ul className="space-y-2">
          <Row name="Gateway" status={data.status} />
          <Row name="PostgreSQL" status={data.db} />
          <Row name="Classifier service" status={data.classifier.status} />
          <Row name="Route optimizer service" status={data.routeOptimizer.status} />
        </ul>
      )}
    </div>
  );
}
