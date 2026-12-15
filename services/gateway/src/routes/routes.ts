import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { addresses, areas, pickups, referrals, routes, routeStops, users, vehicles } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { awardPoints } from "../services/rewards.js";
import { slotRules } from "../services/scheduling.js";
import { getSetting } from "../services/settings.js";

const SLOT_LENGTH_MIN = 180;
const isoDate = z.string().date();
const planBody = z.object({ date: isoDate, areaId: z.string().uuid() });
const dayQuery = z.object({ date: isoDate, areaId: z.string().uuid().optional() });
const stopBody = z.object({
  outcome: z.enum(["completed", "missed"]),
  actualWeightKg: z.number().min(0).max(500).optional(),
  sortingVerified: z.boolean().optional(),
});

export const UNASSIGNED_REASON: Record<string, string> = {
  no_vehicles: "No active trucks in this area",
  no_compatible_vehicle: "No truck in this area accepts these waste types",
  too_heavy: "Heavier than any truck's capacity",
  capacity_or_time: "Trucks are full or can't reach it within its slot",
  no_feasible_route: "No feasible route found",
};

export function routesRouter(ctx: AppContext) {
  const { db, config, optimizer } = ctx;
  const router = Router();
  router.use(requireAuth(ctx));
  const tz = config.APP_TIMEZONE;

  /** Routes of a day with their ordered stops, for the admin planner and the collector view. */
  async function loadRoutes(where: ReturnType<typeof and>) {
    const rows = await db
      .select({
        id: routes.id,
        date: routes.date,
        status: routes.status,
        algorithm: routes.algorithm,
        distanceKm: routes.distanceKm,
        durationMin: routes.durationMin,
        fuelL: routes.fuelL,
        co2Kg: routes.co2Kg,
        baselineDistanceKm: routes.baselineDistanceKm,
        savingsPct: routes.savingsPct,
        geometry: routes.geometry,
        area: { id: areas.id, name: areas.name },
        vehicle: { id: vehicles.id, code: vehicles.code, capacityKg: vehicles.capacityKg, allowedCategories: vehicles.allowedCategories },
        collector: { id: users.id, name: users.name },
      })
      .from(routes)
      .innerJoin(areas, eq(areas.id, routes.areaId))
      .innerJoin(vehicles, eq(vehicles.id, routes.vehicleId))
      .leftJoin(users, eq(users.id, routes.collectorId))
      .where(where)
      .orderBy(asc(vehicles.code));
    if (!rows.length) return [];
    const stops = await db
      .select({
        id: routeStops.id,
        routeId: routeStops.routeId,
        seq: routeStops.seq,
        etaMin: routeStops.etaMin,
        status: routeStops.status,
        completedAt: routeStops.completedAt,
        pickup: {
          id: pickups.id,
          slot: pickups.slot,
          categories: pickups.categories,
          estWeightKg: pickups.estWeightKg,
          actualWeightKg: pickups.actualWeightKg,
          notes: pickups.notes,
          sortingVerified: pickups.sortingVerified,
        },
        household: users.name,
        address: { line1: addresses.line1, lat: addresses.lat, lng: addresses.lng },
      })
      .from(routeStops)
      .innerJoin(pickups, eq(pickups.id, routeStops.pickupId))
      .innerJoin(users, eq(users.id, pickups.userId))
      .innerJoin(addresses, eq(addresses.id, pickups.addressId))
      .where(inArray(routeStops.routeId, rows.map((r) => r.id)))
      .orderBy(asc(routeStops.seq));
    return rows.map((r) => {
      const own = stops.filter((s) => s.routeId === r.id);
      return {
        ...r,
        collector: r.collector?.id ? r.collector : null,
        loadKg: Math.round(own.reduce((a, s) => a + s.pickup.estWeightKg, 0) * 10) / 10,
        progress: { done: own.filter((s) => s.status !== "pending").length, total: own.length },
        stops: own.map(({ routeId: _r, ...s }) => s),
      };
    });
  }

  /** Scheduled pickups of the day that are on no route (not planned yet, or didn't fit). */
  const unrouted = (date: string, areaId: string) =>
    db
      .select({ id: pickups.id, slot: pickups.slot, categories: pickups.categories, estWeightKg: pickups.estWeightKg, household: users.name, address: addresses.line1 })
      .from(pickups)
      .innerJoin(users, eq(users.id, pickups.userId))
      .innerJoin(addresses, eq(addresses.id, pickups.addressId))
      .where(and(eq(pickups.date, date), eq(pickups.areaId, areaId), eq(pickups.status, "scheduled")));

  /* ---------------------------------------------------------------- admin */

  router.get("/", requireRole("admin"), async (req, res) => {
    const q = dayQuery.parse(req.query);
    const list = await loadRoutes(and(eq(routes.date, q.date), q.areaId ? eq(routes.areaId, q.areaId) : undefined));
    res.json({ routes: list, unrouted: q.areaId ? await unrouted(q.date, q.areaId) : [] });
  });

  /**
   * Plan (or re-plan) a day's routes for an area. Replaces routes still in "planned" state;
   * refuses once a route of that day has started. Runs in one transaction under an advisory lock,
   * so two admins planning the same day can't create duplicate routes.
   */
  router.post("/plan", requireRole("admin"), async (req, res) => {
    const { date, areaId } = planBody.parse(req.body);
    const [area] = await db.select().from(areas).where(eq(areas.id, areaId));
    if (!area) throw new HttpError(404, "Area not found");
    const rules = await slotRules(db, tz);
    const params = {
      avg_speed_kmh: await getSetting(db, "avg_speed_kmh", 18),
      service_min: await getSetting(db, "service_min_per_stop", 4),
      fuel_l_per_km: await getSetting(db, "fuel_l_per_km", 0.4),
      co2_kg_per_l: await getSetting(db, "co2_kg_per_l", 2.68),
      time_limit_s: 5,
    };

    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`plan|${date}|${areaId}`}))`);
      const started = await tx
        .select({ id: routes.id })
        .from(routes)
        .where(and(eq(routes.date, date), eq(routes.areaId, areaId), inArray(routes.status, ["in_progress", "completed"])));
      if (started.length) throw new HttpError(409, "Collection has already started for this day, so it can't be re-planned", "already_started");

      // Undo the previous plan: its pickups go back to "scheduled" and its routes are removed.
      const old = await tx.select({ id: routes.id }).from(routes).where(and(eq(routes.date, date), eq(routes.areaId, areaId), eq(routes.status, "planned")));
      if (old.length) {
        const ids = old.map((r) => r.id);
        await tx.update(pickups).set({ status: "scheduled", routeId: null }).where(and(inArray(pickups.routeId, ids), eq(pickups.status, "assigned")));
        await tx.delete(routes).where(inArray(routes.id, ids));
      }

      const due = await tx
        .select({ id: pickups.id, slot: pickups.slot, categories: pickups.categories, estWeightKg: pickups.estWeightKg, lat: addresses.lat, lng: addresses.lng })
        .from(pickups)
        .innerJoin(addresses, eq(addresses.id, pickups.addressId))
        .where(and(eq(pickups.date, date), eq(pickups.areaId, areaId), eq(pickups.status, "scheduled")));
      const fleet = await tx.select().from(vehicles).where(and(eq(vehicles.areaId, areaId), eq(vehicles.active, true))).orderBy(asc(vehicles.code));
      if (!due.length) return { plan: null, routeIds: [] as string[] };

      const plan = await optimizer.optimize({
        vehicles: fleet.map((v) => ({ id: v.id, capacity_kg: v.capacityKg, depot: { lat: v.depotLat, lng: v.depotLng }, allowed_categories: v.allowedCategories })),
        stops: due.map((p) => ({
          id: p.id,
          location: { lat: p.lat, lng: p.lng },
          demand_kg: p.estWeightKg,
          categories: p.categories,
          window_start_min: rules.startHours[p.slot] * 60,
          window_end_min: rules.startHours[p.slot] * 60 + SLOT_LENGTH_MIN,
        })),
        params,
      });

      // Collectors of the area take routes in turn.
      const crew = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, "collector"), eq(users.areaId, areaId), eq(users.isActive, true)))
        .orderBy(asc(users.name));
      const routeIds: string[] = [];
      for (const [i, r] of plan.routes.entries()) {
        const [row] = await tx
          .insert(routes)
          .values({
            date,
            areaId,
            vehicleId: r.vehicle_id,
            collectorId: crew.length ? crew[i % crew.length].id : null,
            algorithm: plan.algorithm,
            distanceKm: r.distance_km,
            durationMin: r.duration_min,
            fuelL: r.fuel_l,
            co2Kg: r.co2_kg,
            baselineDistanceKm: r.baseline_distance_km,
            baselineFuelL: r.baseline_fuel_l,
            savingsPct: r.savings_pct,
            geometry: r.geometry,
          })
          .returning({ id: routes.id });
        routeIds.push(row.id);
        await tx.insert(routeStops).values(r.stops.map((s) => ({ routeId: row.id, pickupId: s.id, seq: s.seq, etaMin: s.eta_min })));
        await tx.update(pickups).set({ status: "assigned", routeId: row.id }).where(inArray(pickups.id, r.stops.map((s) => s.id)));
      }
      return { plan, routeIds };
    });

    const reasons = new Map(result.plan?.unassigned.map((u) => [u.id, UNASSIGNED_REASON[u.reason] ?? u.reason]) ?? []);
    const left = await unrouted(date, areaId);
    res.json({
      routes: result.routeIds.length ? await loadRoutes(inArray(routes.id, result.routeIds)) : [],
      unrouted: left.map((p) => ({ ...p, reason: reasons.get(p.id) ?? null })),
      totals: result.plan?.totals ?? null,
      assumptions: result.plan?.assumptions ?? null,
      solveMs: result.plan?.solve_ms ?? null,
      message: result.plan ? null : "No scheduled pickups for this day and area.",
    });
  });

  router.patch("/:id", requireRole("admin"), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { collectorId } = z.object({ collectorId: z.string().uuid().nullable() }).parse(req.body);
    if (collectorId) {
      const [c] = await db.select({ role: users.role, isActive: users.isActive }).from(users).where(eq(users.id, collectorId));
      if (c?.role !== "collector" || !c.isActive) throw new HttpError(400, "Pick an active collector", "bad_collector");
    }
    const [row] = await db.update(routes).set({ collectorId }).where(eq(routes.id, id)).returning({ id: routes.id });
    if (!row) throw new HttpError(404, "Route not found");
    res.json({ route: (await loadRoutes(eq(routes.id, id)))[0] });
  });

  /** Active collectors (for the assign dropdown). */
  router.get("/collectors", requireRole("admin"), async (req, res) => {
    const { areaId } = z.object({ areaId: z.string().uuid().optional() }).parse(req.query);
    const rows = await db
      .select({ id: users.id, name: users.name, areaId: users.areaId })
      .from(users)
      .where(and(eq(users.role, "collector"), eq(users.isActive, true), areaId ? eq(users.areaId, areaId) : undefined))
      .orderBy(asc(users.name));
    res.json({ collectors: rows });
  });

  /* ---------------------------------------------------------------- collector */

  router.get("/mine", requireRole("collector"), async (req, res) => {
    const { date } = z.object({ date: isoDate }).parse(req.query);
    res.json({ routes: await loadRoutes(and(eq(routes.date, date), eq(routes.collectorId, req.user!.id))) });
  });

  /** The route must be the collector's own (admins may act on any route). */
  const ownRoute = async (req: Request) => {
    const id = z.string().uuid().parse(req.params.id);
    const [r] = await db.select().from(routes).where(eq(routes.id, id));
    if (!r || (req.user!.role === "collector" && r.collectorId !== req.user!.id)) throw new HttpError(404, "Route not found");
    if (r.status === "completed" || r.status === "cancelled") throw new HttpError(409, "This route is already finished", "route_finished");
    return r;
  };

  router.post("/:id/start", requireRole("collector", "admin"), async (req, res) => {
    const r = await ownRoute(req);
    await db.transaction(async (tx) => {
      await tx.update(routes).set({ status: "in_progress" }).where(eq(routes.id, r.id));
      await tx.update(pickups).set({ status: "en_route" }).where(and(eq(pickups.routeId, r.id), eq(pickups.status, "assigned")));
    });
    res.json({ route: (await loadRoutes(eq(routes.id, r.id)))[0] });
  });

  /**
   * Record a stop: collected (with weight and whether sorting was right) or missed.
   * Collected pickups earn the household points; a correctly sorted pickup earns a bonus, and a referred
   * household's first collected pickup rewards whoever referred them. The last stop completes the route.
   */
  router.post("/:id/stops/:stopId", requireRole("collector", "admin"), async (req, res) => {
    const r = await ownRoute(req);
    const stopId = z.string().uuid().parse(req.params.stopId);
    const b = stopBody.parse(req.body);
    const awards = await db.transaction(async (tx) => {
      const [stop] = await tx.select().from(routeStops).where(and(eq(routeStops.id, stopId), eq(routeStops.routeId, r.id))).for("update");
      if (!stop) throw new HttpError(404, "Stop not found");
      if (stop.status !== "pending") throw new HttpError(409, "This stop is already recorded", "stop_done");
      const now = new Date();
      if (r.status === "planned") {
        await tx.update(routes).set({ status: "in_progress" }).where(eq(routes.id, r.id));
        await tx.update(pickups).set({ status: "en_route" }).where(and(eq(pickups.routeId, r.id), eq(pickups.status, "assigned")));
      }
      await tx.update(routeStops).set({ status: b.outcome, completedAt: now }).where(eq(routeStops.id, stop.id));
      const [p] = await tx
        .update(pickups)
        .set(
          b.outcome === "completed"
            ? { status: "completed", completedAt: now, actualWeightKg: b.actualWeightKg ?? null, sortingVerified: b.sortingVerified ?? null }
            : { status: "missed" },
        )
        .where(eq(pickups.id, stop.pickupId))
        .returning({ id: pickups.id, userId: pickups.userId });

      const given: { userId: string; trigger: string; points: number }[] = [];
      if (b.outcome === "completed") {
        const award = async (userId: string, trigger: "pickup_on_time" | "scan_verified" | "referral", sourceId: string) => {
          const a = await awardPoints(tx, { userId, trigger, sourceType: "pickup", sourceId, timezone: tz });
          if (a.awarded) given.push({ userId, trigger, points: a.awarded });
        };
        await award(p.userId, "pickup_on_time", p.id);
        if (b.sortingVerified) await award(p.userId, "scan_verified", p.id);
        const [ref] = await tx
          .update(referrals)
          .set({ rewardedAt: now })
          .where(and(eq(referrals.refereeId, p.userId), sql`${referrals.rewardedAt} is null`))
          .returning({ referrerId: referrals.referrerId });
        if (ref) await award(ref.referrerId, "referral", p.userId);
      }

      const [{ pending }] = await tx
        .select({ pending: sql<number>`count(*)::int` })
        .from(routeStops)
        .where(and(eq(routeStops.routeId, r.id), eq(routeStops.status, "pending")));
      if (pending === 0) await tx.update(routes).set({ status: "completed" }).where(eq(routes.id, r.id));
      return given;
    });
    res.json({ route: (await loadRoutes(eq(routes.id, r.id)))[0], awards });
  });

  return router;
}
