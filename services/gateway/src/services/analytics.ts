import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { addDays, todayIn } from "../lib/dates.js";
import { getSetting } from "./settings.js";

/**
 * Admin analytics. Everything is computed from the operational tables (pickups, routes, scans, hub visits,
 * points ledger); nothing is stored or estimated here except the CO2e factors, which come from settings.
 * Dates are local calendar dates in the app's time zone.
 */

export interface Range {
  from: string;
  to: string;
  areaId?: string;
}

const DEFAULT_CO2E = { plastic: 1.0, paper: 2.9, glass: 0.3, metal: 4.4, organic: 0.6, other: 0 }; // same as the seeded setting

const n = (v: unknown) => Number(v ?? 0);
const r1 = (v: unknown) => Math.round(n(v) * 10) / 10;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Local date of a timestamp column. */
const localDate = (col: SQL, tz: string) => sql`(${col} at time zone ${tz})::date`;
const areaFilter = (col: SQL, areaId?: string) => (areaId ? sql`and ${col} = ${areaId}` : sql``);

/** The same length of time just before the range, for "vs previous period" deltas. */
export function previousRange(r: Range): Range {
  const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000) + 1;
  return { from: addDays(r.from, -days), to: addDays(r.from, -1), areaId: r.areaId };
}

/** Headline numbers for a range. */
export async function kpis(db: Db, tz: string, r: Range) {
  const factors = await getSetting<Record<string, number>>(db, "co2e_kg_per_kg", DEFAULT_CO2E);
  const { rows } = await db.execute(sql`
    with p as (
      select status, coalesce(actual_weight_kg, est_weight_kg) as kg, categories
      from pickups where date between ${r.from} and ${r.to} ${areaFilter(sql`area_id`, r.areaId)}
    ), split as (
      select unnest(categories)::text as category, kg / cardinality(categories) as kg from p where status = 'completed'
    ), hh as (
      select id, created_at from users where role = 'household' ${areaFilter(sql`area_id`, r.areaId)}
    ), active as (
      select user_id from scans where ${localDate(sql`created_at`, tz)} between ${r.from} and ${r.to}
      union select user_id from hub_visits where visit_date between ${r.from} and ${r.to}
      union select user_id from pickups where date between ${r.from} and ${r.to} and status = 'completed'
    )
    select
      (select count(*) from p where status = 'completed') as completed,
      (select count(*) from p where status = 'missed') as missed,
      (select count(*) from p where status = 'cancelled') as cancelled,
      (select count(*) from p where status in ('scheduled', 'assigned', 'en_route')) as open,
      (select coalesce(sum(kg), 0) from p where status = 'completed') as kg,
      (select coalesce(json_object_agg(category, kg), '{}') from (select category, sum(kg) as kg from split group by 1) c) as by_category,
      (select count(*) from hh) as households,
      (select count(*) from hh where ${localDate(sql`created_at`, tz)} between ${r.from} and ${r.to}) as new_households,
      (select count(*) from active a join hh on hh.id = a.user_id) as active_households,
      (select count(*) from scans s join hh on hh.id = s.user_id where ${localDate(sql`s.created_at`, tz)} between ${r.from} and ${r.to}) as scans,
      (select count(*) from hub_visits v join hh on hh.id = v.user_id where v.visit_date between ${r.from} and ${r.to}) as hub_visits,
      (select coalesce(sum(delta) filter (where delta > 0 and trigger not in ('redemption', 'donation')), 0)
         from points_ledger l join hh on hh.id = l.user_id where ${localDate(sql`l.created_at`, tz)} between ${r.from} and ${r.to}) as points_earned,
      (select count(*) from redemptions x join hh on hh.id = x.user_id where ${localDate(sql`x.created_at`, tz)} between ${r.from} and ${r.to}) as redemptions
  `);
  const k = rows[0] as Record<string, unknown>;
  const byCategory = Object.fromEntries(Object.entries((k.by_category ?? {}) as Record<string, number>).map(([c, v]) => [c, r1(v)]));
  const kg = n(k.kg);
  const diverted = Object.entries(byCategory).reduce((a, [c, v]) => a + (c === "other" ? 0 : v), 0);
  const co2e = Object.entries(byCategory).reduce((a, [c, v]) => a + v * (factors[c] ?? 0), 0);
  const completed = n(k.completed);
  const missed = n(k.missed);
  return {
    pickups: { completed, missed, cancelled: n(k.cancelled), open: n(k.open), completionRate: pct(completed, completed + missed) },
    kgCollected: r1(kg),
    kgDiverted: r1(diverted),
    diversionRate: pct(diverted, kg),
    co2eAvoidedKg: r1(co2e),
    byCategory,
    households: { total: n(k.households), new: n(k.new_households), active: n(k.active_households), activeRate: pct(n(k.active_households), n(k.households)) },
    scans: n(k.scans),
    hubVisits: n(k.hub_visits),
    pointsEarned: n(k.points_earned),
    redemptions: n(k.redemptions),
  };
}

/** Per-day pickups and kg, with every day in the range present (zeros included). */
export async function daily(db: Db, r: Range) {
  const { rows } = await db.execute(sql`
    select d::date::text as date,
           count(p.id) filter (where p.status = 'completed')::int as completed,
           count(p.id) filter (where p.status = 'missed')::int as missed,
           coalesce(sum(coalesce(p.actual_weight_kg, p.est_weight_kg)) filter (where p.status = 'completed'), 0)::float as kg
    from generate_series(${r.from}::date, ${r.to}::date, interval '1 day') d
    left join pickups p on p.date = d::date ${areaFilter(sql`p.area_id`, r.areaId)}
    group by d order by d`);
  return rows.map((x) => ({ date: String(x.date), completed: n(x.completed), missed: n(x.missed), kg: r1(x.kg) }));
}

/** Weekly engagement (weeks start Monday). */
export async function weeklyEngagement(db: Db, tz: string, r: Range) {
  const { rows } = await db.execute(sql`
    with weeks as (select generate_series(date_trunc('week', ${r.from}::date), ${r.to}::date, interval '1 week')::date as wk),
    hh as (select id from users where role = 'household' ${areaFilter(sql`area_id`, r.areaId)}),
    s as (select date_trunc('week', ${localDate(sql`created_at`, tz)})::date as wk, user_id from scans where user_id in (select id from hh)
          and ${localDate(sql`created_at`, tz)} between ${r.from} and ${r.to}),
    v as (select date_trunc('week', visit_date)::date as wk, user_id from hub_visits where user_id in (select id from hh) and visit_date between ${r.from} and ${r.to}),
    p as (select date_trunc('week', date)::date as wk, user_id from pickups where user_id in (select id from hh) and status = 'completed' and date between ${r.from} and ${r.to})
    select wk::text as week,
      (select count(*) from s where s.wk = weeks.wk)::int as scans,
      (select count(*) from v where v.wk = weeks.wk)::int as hub_visits,
      (select count(distinct user_id) from (select user_id from s where s.wk = weeks.wk union all select user_id from v where v.wk = weeks.wk
         union all select user_id from p where p.wk = weeks.wk) a)::int as active_households
    from weeks order by wk`);
  return rows.map((x) => ({ week: String(x.week), scans: n(x.scans), hubVisits: n(x.hub_visits), activeHouseholds: n(x.active_households) }));
}

/** Per-area comparison. */
export async function byArea(db: Db, r: Range) {
  const { rows } = await db.execute(sql`
    select a.id, a.name,
      (select count(*) from pickups p where p.area_id = a.id and p.date between ${r.from} and ${r.to} and p.status = 'completed')::int as completed,
      (select count(*) from pickups p where p.area_id = a.id and p.date between ${r.from} and ${r.to} and p.status = 'missed')::int as missed,
      (select coalesce(sum(coalesce(actual_weight_kg, est_weight_kg)), 0) from pickups p where p.area_id = a.id and p.date between ${r.from} and ${r.to} and p.status = 'completed')::float as kg,
      (select coalesce(sum(distance_km), 0) from routes x where x.area_id = a.id and x.date between ${r.from} and ${r.to} and x.status <> 'cancelled')::float as km,
      (select coalesce(sum(baseline_distance_km - distance_km), 0) from routes x where x.area_id = a.id and x.date between ${r.from} and ${r.to} and x.status <> 'cancelled')::float as saved_km
    from areas a ${r.areaId ? sql`where a.id = ${r.areaId}` : sql``} order by a.name`);
  return rows.map((x) => ({
    id: String(x.id),
    name: String(x.name),
    completed: n(x.completed),
    missed: n(x.missed),
    completionRate: pct(n(x.completed), n(x.completed) + n(x.missed)),
    kg: r1(x.kg),
    km: r1(x.km),
    savedKm: r1(x.saved_km),
  }));
}

/** Route efficiency: actual vs nearest-neighbour baseline, fuel and CO2 saved, truck load. */
export async function routeInsights(db: Db, r: Range) {
  const co2PerL = await getSetting(db, "co2_kg_per_l", 2.68);
  const { rows } = await db.execute(sql`
    with x as (
      select r.*, v.capacity_kg,
        (select count(*) from route_stops s where s.route_id = r.id)::int as stops,
        (select coalesce(sum(p.est_weight_kg), 0) from route_stops s join pickups p on p.id = s.pickup_id where s.route_id = r.id)::float as load_kg
      from routes r join vehicles v on v.id = r.vehicle_id
      where r.date between ${r.from} and ${r.to} and r.status <> 'cancelled' ${areaFilter(sql`r.area_id`, r.areaId)}
    )
    select count(*)::int as routes, coalesce(sum(distance_km), 0)::float as km, coalesce(sum(baseline_distance_km), 0)::float as baseline_km,
           coalesce(sum(fuel_l), 0)::float as fuel, coalesce(sum(baseline_fuel_l), 0)::float as baseline_fuel,
           coalesce(avg(stops), 0)::float as avg_stops, coalesce(avg(load_kg / nullif(capacity_kg, 0)), 0)::float as avg_load,
           coalesce(json_agg(json_build_object('date', date::text, 'km', distance_km, 'baselineKm', baseline_distance_km)) filter (where true), '[]') as per_route
    from x`);
  const t = rows[0] as Record<string, unknown>;
  // Per day totals for the chart.
  const perDay = new Map<string, { km: number; baselineKm: number }>();
  for (const p of (t.per_route ?? []) as { date: string; km: number; baselineKm: number }[]) {
    const d = perDay.get(p.date) ?? { km: 0, baselineKm: 0 };
    d.km += p.km;
    d.baselineKm += p.baselineKm;
    perDay.set(p.date, d);
  }
  const km = n(t.km);
  const baseline = n(t.baseline_km);
  const fuelSaved = n(t.baseline_fuel) - n(t.fuel);
  return {
    routes: n(t.routes),
    distanceKm: r1(km),
    baselineKm: r1(baseline),
    savedKm: r1(baseline - km),
    savedPct: pct(baseline - km, baseline),
    fuelSavedL: r1(fuelSaved),
    co2SavedKg: r1(fuelSaved * co2PerL),
    avgStopsPerRoute: r1(t.avg_stops),
    avgLoadPct: Math.round(n(t.avg_load) * 1000) / 10,
    perDay: [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, km: r1(v.km), baselineKm: r1(v.baselineKm) })),
    baseline: "Nearest-neighbour: the same trucks, slot by slot, always driving to the closest remaining stop.",
  };
}

/** Sorting Assistant quality: how often the model is unsure and how often households correct it. */
export async function scanQuality(db: Db, tz: string, r: Range) {
  const threshold = await getSetting(db, "low_confidence_threshold", 0.6);
  const { rows } = await db.execute(sql`
    select model_version, count(*)::int as total,
           count(*) filter (where confidence < ${threshold})::int as low,
           count(*) filter (where corrected_category is not null and corrected_category <> category)::int as corrected
    from scans s ${r.areaId ? sql`join users u on u.id = s.user_id and u.area_id = ${r.areaId}` : sql``}
    where ${localDate(sql`s.created_at`, tz)} between ${r.from} and ${r.to}
    group by model_version order by total desc`);
  const total = rows.reduce((a, x) => a + n(x.total), 0);
  const low = rows.reduce((a, x) => a + n(x.low), 0);
  const corrected = rows.reduce((a, x) => a + n(x.corrected), 0);
  return {
    total,
    lowConfidencePct: pct(low, total),
    correctedPct: pct(corrected, total),
    threshold,
    byModel: rows.map((x) => ({ modelVersion: String(x.model_version), total: n(x.total), lowConfidencePct: pct(n(x.low), n(x.total)) })),
  };
}

/** Pickup density on a ~400 m grid, for the heatmap. */
export async function heatmap(db: Db, r: Range & { status: "all" | "missed" }) {
  const cell = 0.004;
  const { rows } = await db.execute(sql`
    select round(a.lat / ${cell}) * ${cell} as lat, round(a.lng / ${cell}) * ${cell} as lng, count(*)::int as count
    from pickups p join addresses a on a.id = p.address_id
    where p.date between ${r.from} and ${r.to} ${areaFilter(sql`p.area_id`, r.areaId)}
      and ${r.status === "missed" ? sql`p.status = 'missed'` : sql`p.status <> 'cancelled'`}
    group by 1, 2 order by count desc limit 2000`);
  const cells = rows.map((x) => ({ lat: Number(n(x.lat).toFixed(4)), lng: Number(n(x.lng).toFixed(4)), count: n(x.count) }));
  return { cellSizeDeg: cell, max: cells[0]?.count ?? 0, total: cells.reduce((a, c) => a + c.count, 0), cells };
}

/* ------------------------------------------------------------------ alerts */

export interface Alert {
  id: string;
  severity: "high" | "medium" | "info";
  title: string;
  detail: string;
  recommendation: string;
  link?: string;
}

export const DEFAULT_ALERT_THRESHOLDS = {
  slotFullPct: 85,
  reportAgeHours: 48,
  lowStock: 5,
  missedRatePct: 10,
  missedMinPickups: 20,
  idleHubDays: 30,
  lowConfidencePct: 50,
  lowConfidenceMinScans: 20,
};

/** Rule-based alerts with a recommended action. Thresholds live in settings ("alert_thresholds"). */
export async function alerts(db: Db, tz: string, now = new Date()): Promise<Alert[]> {
  const t = { ...DEFAULT_ALERT_THRESHOLDS, ...(await getSetting<Partial<typeof DEFAULT_ALERT_THRESHOLDS>>(db, "alert_thresholds", {})) };
  const today = todayIn(tz, now);
  const tomorrow = addDays(today, 1);
  const out: Alert[] = [];

  const full = await db.execute(sql`
    select a.name, p.date::text as date, p.slot::text as slot, count(*)::int as booked, a.slot_capacity as capacity
    from pickups p join areas a on a.id = p.area_id
    where p.date between ${today} and ${addDays(today, 7)} and p.status in ('scheduled', 'assigned', 'en_route')
    group by a.name, p.date, p.slot, a.slot_capacity
    having count(*) * 100 >= a.slot_capacity * ${t.slotFullPct}
    order by p.date, a.name limit 20`);
  for (const x of full.rows)
    out.push({
      id: `slot:${x.name}:${x.date}:${x.slot}`,
      severity: n(x.booked) >= n(x.capacity) ? "high" : "medium",
      title: `${x.name}: ${x.slot} slot on ${x.date} is ${Math.round((n(x.booked) / n(x.capacity)) * 100)}% booked`,
      detail: `${x.booked} of ${x.capacity} places taken.`,
      recommendation: "Raise the area's slot capacity or add a truck for that day.",
      link: "/admin/routes",
    });

  const unplanned = await db.execute(sql`
    select a.name, count(*)::int as n from pickups p join areas a on a.id = p.area_id
    where p.date = ${tomorrow} and p.status = 'scheduled' group by a.name order by a.name`);
  if (unplanned.rows.length) {
    const total = unplanned.rows.reduce((a, x) => a + n(x.n), 0);
    out.push({
      id: `unplanned:${tomorrow}`,
      severity: "info",
      title: `${total} pickup${total === 1 ? "" : "s"} tomorrow aren't on a route yet`,
      detail: `${unplanned.rows.map((x) => `${x.name} ${x.n}`).join(", ")} (${tomorrow}).`,
      recommendation: "Plan routes for tomorrow so crews get their stop lists.",
      link: "/admin/routes",
    });
  }

  const missed = await db.execute(sql`
    select a.name, count(*) filter (where p.status = 'missed')::int as missed, count(*) filter (where p.status in ('missed', 'completed'))::int as done
    from pickups p join areas a on a.id = p.area_id
    where p.date between ${addDays(today, -7)} and ${addDays(today, -1)} group by a.name`);
  for (const x of missed.rows) {
    const rate = (n(x.missed) / Math.max(1, n(x.done))) * 100;
    if (n(x.done) >= t.missedMinPickups && rate > t.missedRatePct)
      out.push({
        id: `missed:${x.name}`,
        severity: rate > t.missedRatePct * 2 ? "high" : "medium",
        title: `${x.name}: ${Math.round(rate)}% of pickups missed in the last 7 days`,
        detail: `${x.missed} of ${x.done} pickups were missed.`,
        recommendation: "Check route length and crew size for this area; look at the missed-pickup heatmap.",
        link: "/admin/analytics",
      });
  }

  const [reports] = (
    await db.execute(sql`select count(*)::int as n from dumping_reports where status = 'pending' and created_at < ${new Date(now.getTime() - t.reportAgeHours * 3600_000).toISOString()}::timestamptz`)
  ).rows;
  if (n(reports.n) > 0)
    out.push({
      id: "reports:old",
      severity: "medium",
      title: `${reports.n} dumping report${n(reports.n) === 1 ? "" : "s"} waiting more than ${t.reportAgeHours} hours`,
      detail: "Residents only get points after a review.",
      recommendation: "Review the queue.",
      link: "/admin/rewards",
    });

  const stock = await db.execute(sql`select title, stock from rewards_catalog where active and stock <= ${t.lowStock} and (expires_at is null or expires_at > now()) order by stock`);
  for (const x of stock.rows)
    out.push({
      id: `stock:${x.title}`,
      severity: n(x.stock) === 0 ? "high" : "info",
      title: n(x.stock) === 0 ? `"${x.title}" is out of stock` : `"${x.title}" has ${x.stock} left`,
      detail: "Households can't redeem it once stock runs out.",
      recommendation: "Top up the stock or hide the reward.",
      link: "/admin/rewards",
    });

  const idle = await db.execute(sql`
    select h.name from hubs h where h.active and h.created_at < now() - make_interval(days => ${t.idleHubDays})
      and not exists (select 1 from hub_visits v where v.hub_id = h.id and v.visit_date >= ${addDays(today, -t.idleHubDays)})
    order by h.name limit 10`);
  for (const x of idle.rows)
    out.push({
      id: `hub:${x.name}`,
      severity: "info",
      title: `No check-ins at ${x.name} in ${t.idleHubDays} days`,
      detail: "The hub may be closed, hard to find, or its QR poster missing.",
      recommendation: "Confirm the hours and location, or reprint the QR poster.",
      link: "/admin/hubs",
    });

  const [scans] = (
    await db.execute(sql`select count(*)::int as total, count(*) filter (where confidence < ${await getSetting(db, "low_confidence_threshold", 0.6)})::int as low
      from scans where created_at >= now() - interval '7 days'`)
  ).rows;
  const lowPct = (n(scans.low) / Math.max(1, n(scans.total))) * 100;
  if (n(scans.total) >= t.lowConfidenceMinScans && lowPct > t.lowConfidencePct)
    out.push({
      id: "classifier:low-confidence",
      severity: "medium",
      title: `${Math.round(lowPct)}% of scans in the last 7 days were low-confidence`,
      detail: `${scans.low} of ${scans.total} scans needed the household to confirm the category.`,
      recommendation: "Train the waste model (services/classifier/train) and deploy it; household corrections can be used as extra training data.",
      link: "/sort",
    });

  const order = { high: 0, medium: 1, info: 2 };
  return out.sort((a, b) => order[a.severity] - order[b.severity]);
}

/* ------------------------------------------------------------------ CSV export */

/** RFC 4180 quoting, plus a leading ' on values a spreadsheet would run as a formula. */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join("|") : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (columns: string[], rows: Record<string, unknown>[]) =>
  [columns.join(","), ...rows.map((r) => columns.map((c) => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";

export const EXPORTS = ["pickups", "routes", "scans", "hub-visits", "points"] as const;
export type ExportName = (typeof EXPORTS)[number];
export const EXPORT_ROW_LIMIT = 100_000;

/** Operational data for the range. No names, emails or street addresses: user and pickup IDs only. */
export async function exportRows(db: Db, tz: string, name: ExportName, r: Range): Promise<{ columns: string[]; rows: Record<string, unknown>[] }> {
  const area = (col: string) => areaFilter(sql.raw(col), r.areaId);
  const q = async (query: SQL) => (await db.execute(sql`${query} limit ${EXPORT_ROW_LIMIT}`)).rows as Record<string, unknown>[];
  switch (name) {
    case "pickups":
      return {
        columns: ["id", "date", "slot", "area", "status", "categories", "est_weight_kg", "actual_weight_kg", "route_id", "sorting_verified", "completed_at", "user_id", "is_seed"],
        rows: await q(sql`select p.id, p.date::text as date, p.slot, a.name as area, p.status, array_to_string(p.categories, '|') as categories, p.est_weight_kg, p.actual_weight_kg, p.route_id,
          p.sorting_verified, p.completed_at, p.user_id, p.is_seed from pickups p join areas a on a.id = p.area_id
          where p.date between ${r.from} and ${r.to} ${area("p.area_id")} order by p.date, a.name`),
      };
    case "routes":
      return {
        columns: ["id", "date", "area", "vehicle", "status", "stops", "distance_km", "baseline_distance_km", "savings_pct", "duration_min", "fuel_l", "baseline_fuel_l", "co2_kg", "algorithm", "is_seed"],
        rows: await q(sql`select r.id, r.date::text as date, a.name as area, v.code as vehicle, r.status,
          (select count(*) from route_stops s where s.route_id = r.id) as stops, r.distance_km, r.baseline_distance_km, r.savings_pct, r.duration_min,
          r.fuel_l, r.baseline_fuel_l, r.co2_kg, r.algorithm, r.is_seed from routes r join areas a on a.id = r.area_id join vehicles v on v.id = r.vehicle_id
          where r.date between ${r.from} and ${r.to} ${area("r.area_id")} order by r.date, a.name`),
      };
    case "scans":
      return {
        columns: ["id", "created_at", "category", "corrected_category", "confidence", "model_version", "verified", "user_id", "is_seed"],
        rows: await q(sql`select s.id, s.created_at, s.category, s.corrected_category, round(s.confidence::numeric, 4) as confidence, s.model_version,
          s.verified_at is not null as verified, s.user_id, s.is_seed from scans s join users u on u.id = s.user_id
          where ${localDate(sql`s.created_at`, tz)} between ${r.from} and ${r.to} ${area("u.area_id")} order by s.created_at`),
      };
    case "hub-visits":
      return {
        columns: ["id", "visit_date", "hub", "method", "distance_m", "user_id", "is_seed"],
        rows: await q(sql`select v.id, v.visit_date::text as visit_date, h.name as hub, v.method, round(v.distance_m::numeric) as distance_m, v.user_id, v.is_seed
          from hub_visits v join hubs h on h.id = v.hub_id ${r.areaId ? sql`and h.area_id = ${r.areaId}` : sql``}
          where v.visit_date between ${r.from} and ${r.to} order by v.visit_date`),
      };
    case "points":
      return {
        columns: ["id", "created_at", "trigger", "delta", "balance_after", "source_type", "user_id", "is_seed"],
        rows: await q(sql`select l.id, l.created_at, l.trigger, l.delta, l.balance_after, l.source_type, l.user_id, l.is_seed
          from points_ledger l join users u on u.id = l.user_id
          where ${localDate(sql`l.created_at`, tz)} between ${r.from} and ${r.to} ${area("u.area_id")} order by l.created_at`),
      };
  }
}
