import { sql } from "drizzle-orm";
import { Router } from "express";
import type { AppContext } from "../app.js";
import { addDays, todayIn } from "../lib/dates.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { leaderboard } from "../services/leaderboard.js";

const n = (v: unknown) => Number(v ?? 0);
const r1 = (v: unknown) => Math.round(n(v) * 10) / 10;

/** Personal dashboards for households and collectors (admins use /api/analytics). */
export function dashboardRouter(ctx: AppContext) {
  const { db, config } = ctx;
  const tz = config.APP_TIMEZONE;
  const router = Router();
  router.use(requireAuth(ctx));

  /** Household: 12 weeks of activity, upcoming pickups, sorting accuracy, this month's rank. */
  router.get("/me", requireRole("household"), async (req, res) => {
    const userId = req.user!.id;
    const today = todayIn(tz);
    const from = addDays(today, -7 * 11);
    const [weeks, upcoming, stats, rank] = await Promise.all([
      db.execute(sql`
        with weeks as (select generate_series(date_trunc('week', ${from}::date), ${today}::date, interval '1 week')::date as wk)
        select wk::text as week,
          (select count(*) from scans where user_id = ${userId} and date_trunc('week', (created_at at time zone ${tz})::date) = wk)::int as scans,
          (select count(*) from pickups where user_id = ${userId} and status = 'completed' and date_trunc('week', date) = wk)::int as pickups,
          (select count(*) from hub_visits where user_id = ${userId} and date_trunc('week', visit_date) = wk)::int as hub_visits,
          (select coalesce(sum(delta), 0) from points_ledger where user_id = ${userId} and delta > 0 and trigger not in ('redemption', 'donation')
             and date_trunc('week', (created_at at time zone ${tz})::date) = wk)::int as points
        from weeks order by wk`),
      db.execute(sql`
        select p.id, p.date::text as date, p.slot, string_to_array(array_to_string(p.categories, ','), ',') as categories, p.status, a.label as address
        from pickups p join addresses a on a.id = p.address_id
        where p.user_id = ${userId} and p.date >= ${today} and p.status in ('scheduled', 'assigned', 'en_route')
        order by p.date, p.slot limit 3`),
      db.execute(sql`
        select
          (select count(*) from scans where user_id = ${userId})::int as scans,
          (select count(*) from scans where user_id = ${userId} and corrected_category is not null and corrected_category <> category)::int as corrected,
          (select count(*) from pickups where user_id = ${userId} and sorting_verified is not null)::int as checked,
          (select count(*) from pickups where user_id = ${userId} and sorting_verified)::int as sorted_right,
          (select count(*) from pickups where user_id = ${userId} and status = 'completed')::int as completed,
          (select count(*) from pickups where user_id = ${userId} and status = 'missed')::int as missed`),
      leaderboard(db, { timezone: tz, period: "monthly", userId, limit: 0 }),
    ]);
    const s = stats.rows[0];
    res.json({
      weeks: weeks.rows.map((w) => ({ week: String(w.week), scans: n(w.scans), pickups: n(w.pickups), hubVisits: n(w.hub_visits), points: n(w.points) })),
      upcoming: upcoming.rows,
      sorting: {
        scans: n(s.scans),
        corrected: n(s.corrected),
        collectorChecks: n(s.checked),
        sortedRightPct: n(s.checked) ? Math.round((n(s.sorted_right) / n(s.checked)) * 100) : null,
      },
      pickups: { completed: n(s.completed), missed: n(s.missed) },
      monthlyRank: rank.you ? { ...rank.you, of: rank.participants } : null,
    });
  });

  /** Collector: today's work and the last 30 days. */
  router.get("/collector", requireRole("collector"), async (req, res) => {
    const userId = req.user!.id;
    const today = todayIn(tz);
    const from = addDays(today, -29);
    const [todayRows, totals, days] = await Promise.all([
      db.execute(sql`
        select count(distinct r.id)::int as routes, count(s.id)::int as stops,
               count(s.id) filter (where s.status = 'completed')::int as done, count(s.id) filter (where s.status = 'missed')::int as missed,
               (select coalesce(sum(distance_km), 0) from routes where collector_id = ${userId} and date = ${today} and status <> 'cancelled')::float as km
        from routes r left join route_stops s on s.route_id = r.id
        where r.collector_id = ${userId} and r.date = ${today} and r.status <> 'cancelled'`),
      db.execute(sql`
        select count(distinct r.id)::int as routes,
               count(s.id) filter (where s.status = 'completed')::int as done, count(s.id) filter (where s.status = 'missed')::int as missed,
               coalesce(sum(coalesce(p.actual_weight_kg, p.est_weight_kg)) filter (where s.status = 'completed'), 0)::float as kg,
               count(p.id) filter (where p.sorting_verified is not null)::int as checked, count(p.id) filter (where p.sorting_verified)::int as sorted_right,
               (select coalesce(sum(distance_km), 0) from routes where collector_id = ${userId} and date between ${from} and ${today})::float as km,
               (select coalesce(sum(baseline_distance_km - distance_km), 0) from routes where collector_id = ${userId} and date between ${from} and ${today})::float as saved_km
        from routes r join route_stops s on s.route_id = r.id join pickups p on p.id = s.pickup_id
        where r.collector_id = ${userId} and r.date between ${from} and ${today}`),
      db.execute(sql`
        select d::date::text as date,
          (select count(*) from route_stops s join routes r on r.id = s.route_id where r.collector_id = ${userId} and r.date = d::date and s.status = 'completed')::int as done,
          (select count(*) from route_stops s join routes r on r.id = s.route_id where r.collector_id = ${userId} and r.date = d::date and s.status = 'missed')::int as missed
        from generate_series(${addDays(today, -13)}::date, ${today}::date, interval '1 day') d order by d`),
    ]);
    const t = todayRows.rows[0];
    const x = totals.rows[0];
    const done = n(x.done);
    res.json({
      today: { routes: n(t.routes), stops: n(t.stops), done: n(t.done), missed: n(t.missed), km: r1(t.km) },
      last30: {
        routes: n(x.routes),
        stopsCompleted: done,
        stopsMissed: n(x.missed),
        completionRate: done + n(x.missed) ? Math.round((done / (done + n(x.missed))) * 1000) / 10 : null,
        kgCollected: r1(x.kg),
        km: r1(x.km),
        savedKm: r1(x.saved_km),
        sortingChecks: n(x.checked),
        sortedRightPct: n(x.checked) ? Math.round((n(x.sorted_right) / n(x.checked)) * 100) : null,
      },
      days: days.rows.map((d) => ({ date: String(d.date), done: n(d.done), missed: n(d.missed) })),
    });
  });

  return router;
}
