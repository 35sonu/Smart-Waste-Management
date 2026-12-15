import { sql } from "drizzle-orm";
import { Router } from "express";
import type { AppDeps } from "../app.js";

async function probe(url: string, timeoutMs = 3000) {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? { status: "ok", ...(await res.json()) } : { status: "error", http: res.status };
  } catch {
    return { status: "unreachable" };
  }
}

/** GET /health: checks the database and both downstream services. */
export function healthRouter({ config, db }: AppDeps) {
  const router = Router();
  /** Status of the gateway, the database and both downstream services (503 if the database is down). */
  router.get("/health", async (_req, res) => {
    const started = Date.now();
    const dbStatus = await db
      .execute(sql`select 1`)
      .then(() => "ok")
      .catch(() => "error");
    const [classifier, routeOptimizer] = await Promise.all([probe(config.CLASSIFIER_URL), probe(config.ROUTE_OPTIMIZER_URL)]);
    const ok = dbStatus === "ok";
    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      db: dbStatus,
      classifier,
      routeOptimizer,
      tookMs: Date.now() - started,
    });
  });
  return router;
}
