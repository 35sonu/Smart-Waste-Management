import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { pickups, pointsLedger, referrals, routes, users, vehicles } from "../src/db/schema.js";
import { addDays, todayIn } from "../src/lib/dates.js";
import { HttpError } from "../src/lib/http.js";
import type { OptimizeRequest, OptimizeResponse, RouteOptimizer } from "../src/services/optimizer.js";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

/** Puts every stop on the first truck in input order; can leave stops out to simulate "didn't fit". */
class FakeOptimizer implements RouteOptimizer {
  leaveOut = 0;
  last?: OptimizeRequest;
  down = false;
  async optimize(req: OptimizeRequest): Promise<OptimizeResponse> {
    if (this.down) throw new HttpError(503, "The route planner is unavailable right now.", "optimizer_unavailable");
    this.last = req;
    const kept = req.stops.slice(0, req.stops.length - this.leaveOut);
    const v = req.vehicles[0];
    return {
      algorithm: "fake",
      routes: kept.length
        ? [
            {
              vehicle_id: v.id,
              stops: kept.map((s, i) => ({ id: s.id, seq: i + 1, eta_min: s.window_start_min + i * 10 })),
              start_min: 450,
              end_min: 700,
              distance_km: 20,
              duration_min: 250,
              load_kg: 10,
              fuel_l: 8,
              co2_kg: 21.44,
              baseline_distance_km: 25,
              baseline_fuel_l: 10,
              savings_pct: 20,
              geometry: [[v.depot.lat, v.depot.lng], ...kept.map((s) => [s.location.lat, s.location.lng] as [number, number])],
            },
          ]
        : [],
      unassigned: req.stops.slice(kept.length).map((s) => ({ id: s.id, reason: "capacity_or_time" })),
      totals: { distance_km: 20, baseline_distance_km: 25, savings_pct: 20 },
      assumptions: { road_factor: 1.3 },
      solve_ms: 3,
    };
  }
}

const optimizer = new FakeOptimizer();
let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let admin: string;
let collector: string;
let collectorId: string;
let areaId: string;
const date = addDays(todayIn("Asia/Kolkata"), 2);
const as = (t: string) => ({
  get: (u: string) => request(ctx.app).get(u).set("Authorization", `Bearer ${t}`),
  post: (u: string, b?: object) => request(ctx.app).post(u).set("Authorization", `Bearer ${t}`).send(b),
  patch: (u: string, b: object) => request(ctx.app).patch(u).set("Authorization", `Bearer ${t}`).send(b),
});

async function bookFor(email: string, slot = "morning") {
  const u = await createUser(ctx.db, "household", email);
  const t = await login(ctx.app, u.email, u.password);
  const a = await as(t).post("/api/addresses", { line1: `${email} street, Delhi`, lat: 28.63, lng: 77.22 });
  const p = await as(t).post("/api/pickups", { addressId: a.body.address.id, date, slot, categories: ["plastic"], estWeightKg: 4 });
  return { user: u, token: t, pickupId: p.body.pickup.id as string };
}

beforeAll(async () => {
  ctx = await setupTestApp({}, { optimizer });
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => {
  const { area } = await resetDb(ctx.db);
  areaId = area.id;
  optimizer.leaveOut = 0;
  optimizer.down = false;
  await ctx.db.insert(vehicles).values([
    { code: "T-MIX", capacityKg: 1500, areaId, depotLat: 28.64, depotLng: 77.231 },
    { code: "T-REC", capacityKg: 1000, allowedCategories: ["plastic", "paper"], areaId, depotLat: 28.64, depotLng: 77.231 },
  ]);
  const a = await createUser(ctx.db, "admin");
  admin = await login(ctx.app, a.email, a.password);
  const c = await createUser(ctx.db, "collector");
  await ctx.db.update(users).set({ areaId }).where(eq(users.id, c.id));
  collectorId = c.id;
  collector = await login(ctx.app, c.email, c.password);
});

describe("planning", () => {
  it("sends the day's pickups with slot windows and settings, saves routes and assigns pickups", async () => {
    await bookFor("a@test.local", "morning");
    await bookFor("b@test.local", "evening");
    const res = await as(admin).post("/api/routes/plan", { date, areaId });
    expect(res.status).toBe(200);
    expect(optimizer.last!.stops.map((s) => [s.window_start_min, s.window_end_min]).sort()).toEqual([
      [1020, 1200],
      [480, 660],
    ]);
    expect(optimizer.last!.params).toMatchObject({ avg_speed_kmh: 18, service_min: 4, fuel_l_per_km: 0.4 });
    expect(optimizer.last!.vehicles.map((v) => v.allowed_categories)).toEqual([[], ["plastic", "paper"]]);
    const [route] = res.body.routes;
    expect(route).toMatchObject({ status: "planned", distanceKm: 20, savingsPct: 20, collector: { id: collectorId }, progress: { done: 0, total: 2 } });
    expect(route.stops.map((s: { seq: number }) => s.seq)).toEqual([1, 2]);
    const rows = await ctx.db.select().from(pickups);
    expect(rows.every((p) => p.status === "assigned" && p.routeId === route.id)).toBe(true);
  });

  it("re-planning replaces the planned routes instead of duplicating them", async () => {
    await bookFor("a@test.local");
    await as(admin).post("/api/routes/plan", { date, areaId });
    await as(admin).post("/api/routes/plan", { date, areaId });
    expect(await ctx.db.select().from(routes)).toHaveLength(1);
  });

  it("reports pickups that didn't fit, with the reason", async () => {
    await bookFor("a@test.local");
    await bookFor("b@test.local");
    optimizer.leaveOut = 1;
    const res = await as(admin).post("/api/routes/plan", { date, areaId });
    expect(res.body.unrouted).toEqual([expect.objectContaining({ reason: "Trucks are full or can't reach it within its slot" })]);
  });

  it("refuses to re-plan once collection started, and only admins can plan", async () => {
    await bookFor("a@test.local");
    const plan = await as(admin).post("/api/routes/plan", { date, areaId });
    expect((await as(collector).post("/api/routes/plan", { date, areaId })).status).toBe(403);
    await as(collector).post(`/api/routes/${plan.body.routes[0].id}/start`);
    expect((await as(admin).post("/api/routes/plan", { date, areaId })).body.code).toBe("already_started");
  });

  it("handles an empty day and the optimizer being down", async () => {
    const empty = await as(admin).post("/api/routes/plan", { date, areaId });
    expect(empty.body.message).toMatch(/No scheduled pickups/);
    await bookFor("a@test.local");
    optimizer.down = true;
    expect((await as(admin).post("/api/routes/plan", { date, areaId })).body.code).toBe("optimizer_unavailable");
    expect((await ctx.db.select().from(pickups))[0].status).toBe("scheduled"); // rolled back
  });
});

describe("collector", () => {
  it("sees only their routes, records stops, and households earn points", async () => {
    const a = await bookFor("a@test.local");
    const b = await bookFor("b@test.local");
    // b was referred by a; b's first collected pickup rewards a.
    await ctx.db.insert(referrals).values({ referrerId: a.user.id, refereeId: b.user.id });
    const plan = await as(admin).post("/api/routes/plan", { date, areaId });
    const routeId = plan.body.routes[0].id;

    const mine = await as(collector).get(`/api/routes/mine?date=${date}`);
    expect(mine.body.routes).toHaveLength(1);
    const other = await createUser(ctx.db, "collector", "other.collector@test.local");
    const ot = await login(ctx.app, other.email, other.password);
    expect((await as(ot).get(`/api/routes/mine?date=${date}`)).body.routes).toHaveLength(0);
    expect((await as(ot).post(`/api/routes/${routeId}/start`)).status).toBe(404);

    const [s1, s2] = mine.body.routes[0].stops;
    const byPickup = (id: string) => (s1.pickup.id === id ? s1 : s2);
    const r1 = await as(collector).post(`/api/routes/${routeId}/stops/${byPickup(a.pickupId).id}`, { outcome: "completed", actualWeightKg: 3.5, sortingVerified: true });
    expect(r1.body.awards).toEqual([
      { userId: a.user.id, trigger: "pickup_on_time", points: 20 },
      { userId: a.user.id, trigger: "scan_verified", points: 10 },
    ]);
    expect(r1.body.route.status).toBe("in_progress");
    expect((await as(collector).post(`/api/routes/${routeId}/stops/${byPickup(a.pickupId).id}`, { outcome: "completed" })).body.code).toBe("stop_done");

    const r2 = await as(collector).post(`/api/routes/${routeId}/stops/${byPickup(b.pickupId).id}`, { outcome: "completed", sortingVerified: false });
    expect(r2.body.awards).toEqual([
      { userId: b.user.id, trigger: "pickup_on_time", points: 20 },
      { userId: a.user.id, trigger: "referral", points: 50 },
    ]);
    expect(r2.body.route).toMatchObject({ status: "completed", progress: { done: 2, total: 2 } });
    const [pa] = await ctx.db.select().from(pickups).where(eq(pickups.id, a.pickupId));
    expect(pa).toMatchObject({ status: "completed", actualWeightKg: 3.5, sortingVerified: true });
    const ledgerA = await ctx.db.select().from(pointsLedger).where(eq(pointsLedger.userId, a.user.id));
    expect(ledgerA.reduce((s, l) => s + l.delta, 0)).toBe(80);
  });

  it("missed stops earn nothing; households see the status", async () => {
    const a = await bookFor("a@test.local");
    const plan = await as(admin).post("/api/routes/plan", { date, areaId });
    const stop = plan.body.routes[0].stops[0];
    const res = await as(collector).post(`/api/routes/${plan.body.routes[0].id}/stops/${stop.id}`, { outcome: "missed" });
    expect(res.body.awards).toEqual([]);
    const past = await as(a.token).get("/api/pickups?when=past");
    expect(past.body.pickups[0].status).toBe("missed");
  });

  it("admins can reassign a route to another active collector", async () => {
    await bookFor("a@test.local");
    const plan = await as(admin).post("/api/routes/plan", { date, areaId });
    const other = await createUser(ctx.db, "collector", "c2@test.local");
    const res = await as(admin).patch(`/api/routes/${plan.body.routes[0].id}`, { collectorId: other.id });
    expect(res.body.route.collector.id).toBe(other.id);
    const household = await createUser(ctx.db, "household", "h@test.local");
    expect((await as(admin).patch(`/api/routes/${plan.body.routes[0].id}`, { collectorId: household.id })).status).toBe(400);
  });
});

describe("vehicles", () => {
  it("admins manage the fleet", async () => {
    const list = await as(admin).get("/api/vehicles");
    expect(list.body.vehicles.map((v: { code: string }) => v.code)).toEqual(["T-MIX", "T-REC"]);
    const add = await as(admin).post("/api/vehicles", { code: "T-ORG", capacityKg: 800, allowedCategories: ["organic"], areaId, depotLat: 28.6, depotLng: 77.2 });
    expect(add.status).toBe(201);
    expect((await as(admin).post("/api/vehicles", { code: "T-ORG", capacityKg: 800, areaId, depotLat: 28.6, depotLng: 77.2 })).status).toBe(409);
    expect((await as(admin).patch(`/api/vehicles/${add.body.vehicle.id}`, { active: false })).body.vehicle.active).toBe(false);
    expect((await as(collector).get("/api/vehicles")).status).toBe(403);
  });
});
