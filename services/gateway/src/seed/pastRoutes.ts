import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { addresses, areas, pickups, routes, routeStops, users, vehicles } from "../db/schema.js";
import { todayIn } from "../lib/dates.js";
import type { RouteOptimizer } from "../services/optimizer.js";
import { buildOptimizeRequest, optimizerParams } from "../services/routePlanning.js";
import { slotRules } from "../services/scheduling.js";

/**
 * Gives the seeded past days real route history: each past area-day's completed and missed pickups are planned
 * by the actual route optimizer (so distances and savings are computed, not invented), then stored as completed
 * routes with each stop's real outcome. Pickups the optimizer couldn't fit stay without a route.
 */
export async function seedPastRoutes(db: Db, optimizer: RouteOptimizer, timezone: string, log = console.log) {
  const today = todayIn(timezone);
  const rules = await slotRules(db, timezone);
  const params = await optimizerParams(db, 1);
  const days = await db
    .selectDistinct({ date: pickups.date, areaId: pickups.areaId })
    .from(pickups)
    .where(and(lt(pickups.date, today), inArray(pickups.status, ["completed", "missed"]), isNull(pickups.routeId)))
    .orderBy(asc(pickups.date));
  const areaRows = await db.select().from(areas);
  let made = 0;
  for (const [i, { date, areaId }] of days.entries()) {
    const due = await db
      .select({
        id: pickups.id,
        slot: pickups.slot,
        categories: pickups.categories,
        estWeightKg: pickups.estWeightKg,
        lat: addresses.lat,
        lng: addresses.lng,
        status: pickups.status,
        completedAt: pickups.completedAt,
      })
      .from(pickups)
      .innerJoin(addresses, eq(addresses.id, pickups.addressId))
      .where(and(eq(pickups.date, date), eq(pickups.areaId, areaId), inArray(pickups.status, ["completed", "missed"]), isNull(pickups.routeId)));
    const fleet = await db.select().from(vehicles).where(and(eq(vehicles.areaId, areaId), eq(vehicles.active, true))).orderBy(asc(vehicles.code));
    if (!due.length || !fleet.length) continue;
    const plan = await optimizer.optimize(buildOptimizeRequest(fleet, due, rules, params));
    const crew = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, "collector"), eq(users.areaId, areaId)))
      .orderBy(asc(users.name));
    const byId = new Map(due.map((d) => [d.id, d]));
    await db.transaction(async (tx) => {
      for (const [k, r] of plan.routes.entries()) {
        const [row] = await tx
          .insert(routes)
          .values({
            date,
            areaId,
            vehicleId: r.vehicle_id,
            collectorId: crew.length ? crew[k % crew.length].id : null,
            algorithm: plan.algorithm,
            distanceKm: r.distance_km,
            durationMin: r.duration_min,
            fuelL: r.fuel_l,
            co2Kg: r.co2_kg,
            baselineDistanceKm: r.baseline_distance_km,
            baselineFuelL: r.baseline_fuel_l,
            savingsPct: r.savings_pct,
            geometry: r.geometry,
            status: "completed",
            isSeed: true,
          })
          .returning({ id: routes.id });
        await tx.insert(routeStops).values(
          r.stops.map((s) => {
            const p = byId.get(s.id)!;
            return { routeId: row.id, pickupId: s.id, seq: s.seq, etaMin: s.eta_min, status: p.status === "completed" ? ("completed" as const) : ("missed" as const), completedAt: p.completedAt };
          }),
        );
        await tx.update(pickups).set({ routeId: row.id }).where(inArray(pickups.id, r.stops.map((s) => s.id)));
        made++;
      }
    });
    if ((i + 1) % 20 === 0) log(`  planned ${i + 1}/${days.length} past area-days (${areaRows.find((a) => a.id === areaId)?.name} ${date})`);
  }
  const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from routes`)).rows;
  return { areaDays: days.length, routes: made, totalRoutes: n };
}
