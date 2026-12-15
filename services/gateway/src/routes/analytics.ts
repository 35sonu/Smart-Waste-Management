import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { addDays, todayIn } from "../lib/dates.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import {
  alerts,
  byArea,
  daily,
  EXPORT_ROW_LIMIT,
  exportRows,
  EXPORTS,
  heatmap,
  kpis,
  previousRange,
  routeInsights,
  scanQuality,
  toCsv,
  weeklyEngagement,
  type Range,
} from "../services/analytics.js";

const MAX_DAYS = 366;

/** Admin analytics: overview, heatmap, alerts and CSV export. All computed live from the operational tables. */
export function analyticsRouter(ctx: AppContext) {
  const { db, config } = ctx;
  const tz = config.APP_TIMEZONE;
  const router = Router();
  router.use(requireAuth(ctx), requireRole("admin"));

  /** ?from&to (inclusive local dates, default the last 30 days) and optional areaId. */
  const range = (query: unknown): Range => {
    const today = todayIn(tz);
    const q = z
      .object({ from: z.string().date().optional(), to: z.string().date().optional(), areaId: z.string().uuid().optional() })
      .parse(query);
    const to = q.to ?? today;
    const from = q.from ?? addDays(to, -29);
    if (from > to) throw new HttpError(400, "'from' must be on or before 'to'", "bad_range");
    if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_DAYS) throw new HttpError(400, `Choose at most ${MAX_DAYS} days`, "bad_range");
    return { from, to, areaId: q.areaId };
  };

  /** KPIs (with the previous period), daily series, per-area table, route and scan quality for a date range and area. */
  router.get("/overview", async (req, res) => {
    const r = range(req.query);
    const [current, previous, days, weeks, areas, routes, scans] = await Promise.all([
      kpis(db, tz, r),
      kpis(db, tz, previousRange(r)),
      daily(db, r),
      weeklyEngagement(db, tz, r),
      byArea(db, r),
      routeInsights(db, r),
      scanQuality(db, tz, r),
    ]);
    res.json({ range: r, previousRange: previousRange(r), kpis: current, previous, daily: days, weekly: weeks, areas, routes, scans });
  });

  /** Pickup density on a grid, all or missed only. */
  router.get("/heatmap", async (req, res) => {
    const r = range(req.query);
    const { status } = z.object({ status: z.enum(["all", "missed"]).default("all") }).parse(req.query);
    res.json({ range: r, status, ...(await heatmap(db, { ...r, status })) });
  });

  /** Things that need attention, with a recommendation and link. */
  router.get("/alerts", async (_req, res) => {
    res.json({ alerts: await alerts(db, tz) });
  });

  /** CSV export: pickups, routes, scans, hub-visits or points (IDs only). */
  router.get("/export/:dataset", async (req, res) => {
    const dataset = z.enum(EXPORTS).parse(req.params.dataset.replace(/\.csv$/, ""));
    const r = range(req.query);
    const { columns, rows } = await exportRows(db, tz, dataset, r);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="wastewise-${dataset}-${r.from}-to-${r.to}.csv"`);
    if (rows.length >= EXPORT_ROW_LIMIT) res.setHeader("X-Truncated", String(EXPORT_ROW_LIMIT));
    res.send("﻿" + toCsv(columns, rows)); // BOM so Excel reads UTF-8 (e.g. ₹, names of places)
  });

  return router;
}
