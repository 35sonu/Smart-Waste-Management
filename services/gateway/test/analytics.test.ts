import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addresses, dumpingReports, hubs, pickups, rewardsCatalog, routes, routeStops, scans, users, vehicles } from "../src/db/schema.js";
import { addDays, todayIn } from "../src/lib/dates.js";
import { csvCell } from "../src/services/analytics.js";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let admin: string;
let areaId: string;
const TZ = "Asia/Kolkata";
const today = () => todayIn(TZ);
const get = (t: string, u: string) => request(ctx.app).get(u).set("Authorization", `Bearer ${t}`);

async function household(email: string) {
  const u = await createUser(ctx.db, "household", email);
  await ctx.db.update(users).set({ areaId }).where(eq(users.id, u.id));
  const [a] = await ctx.db.insert(addresses).values({ userId: u.id, line1: "1 Test Rd", lat: 28.6328, lng: 77.2197, areaId }).returning();
  return { ...u, addressId: a.id, token: await login(ctx.app, u.email, u.password) };
}
async function pickup(h: { id: string; addressId: string }, date: string, status: "completed" | "missed" | "cancelled" | "scheduled", kg: number, categories: ("plastic" | "paper" | "organic" | "other")[]) {
  const [p] = await ctx.db
    .insert(pickups)
    .values({ userId: h.id, addressId: h.addressId, areaId, date, slot: "morning", categories, estWeightKg: kg, actualWeightKg: status === "completed" ? kg : null, status })
    .returning();
  return p;
}

beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => {
  ({
    area: { id: areaId },
  } = await resetDb(ctx.db));
  const a = await createUser(ctx.db, "admin");
  admin = await login(ctx.app, a.email, a.password);
});

describe("admin overview", () => {
  it("computes pickups, kg by category, diversion, CO2e and the previous period from real rows", async () => {
    const h = await household("h@test.local");
    const y = addDays(today(), -1);
    await pickup(h, y, "completed", 10, ["plastic", "paper"]); // 5 kg each
    await pickup(h, y, "completed", 4, ["other"]);
    await pickup(h, y, "missed", 6, ["organic"]);
    await pickup(h, addDays(today(), -40), "completed", 8, ["organic"]); // previous period
    const res = await get(admin, `/api/analytics/overview?from=${addDays(today(), -29)}&to=${today()}`);
    expect(res.status).toBe(200);
    const k = res.body.kpis;
    expect(k.pickups).toEqual({ completed: 2, missed: 1, cancelled: 0, open: 0, completionRate: 66.7 });
    expect(k.kgCollected).toBe(14);
    expect(k.byCategory).toEqual({ plastic: 5, paper: 5, other: 4 });
    expect(k.kgDiverted).toBe(10);
    expect(k.diversionRate).toBe(71.4);
    expect(k.co2eAvoidedKg).toBe(19.5); // 5 x 1.0 + 5 x 2.9 from the seeded factors
    expect(k.households).toMatchObject({ total: 1, active: 1, activeRate: 100 });
    expect(res.body.previous.pickups.completed).toBe(1);
    expect(res.body.daily).toHaveLength(30);
    expect(res.body.daily.find((d: { date: string }) => d.date === y)).toEqual({ date: y, completed: 2, missed: 1, kg: 14 });
    expect(res.body.areas.find((a: { id: string }) => a.id === areaId)).toMatchObject({ completed: 2, missed: 1, kg: 14 });
  });

  it("reports route savings against the baseline and truck load", async () => {
    const h = await household("h@test.local");
    const p = await pickup(h, today(), "scheduled", 300, ["plastic"]);
    const [v] = await ctx.db.insert(vehicles).values({ code: "T1", capacityKg: 1000, depotLat: 28.6, depotLng: 77.2, areaId }).returning();
    const [r] = await ctx.db
      .insert(routes)
      .values({ date: today(), areaId, vehicleId: v.id, algorithm: "test", distanceKm: 40, durationMin: 100, fuelL: 16, co2Kg: 42.9, baselineDistanceKm: 50, baselineFuelL: 20, savingsPct: 20 })
      .returning();
    await ctx.db.insert(routeStops).values({ routeId: r.id, pickupId: p.id, seq: 1 });
    const res = await get(admin, "/api/analytics/overview");
    expect(res.body.routes).toMatchObject({ routes: 1, distanceKm: 40, baselineKm: 50, savedKm: 10, savedPct: 20, fuelSavedL: 4, co2SavedKg: 10.7, avgStopsPerRoute: 1, avgLoadPct: 30 });
    expect(res.body.routes.perDay).toEqual([{ date: today(), km: 40, baselineKm: 50 }]);
  });

  it("measures how often the Sorting Assistant is unsure or corrected", async () => {
    const h = await household("h@test.local");
    const base = { userId: h.id, group: "recyclable" as const, scores: {}, modelVersion: "m1" };
    await ctx.db.insert(scans).values([
      { ...base, category: "plastic", confidence: 0.9 },
      { ...base, category: "plastic", confidence: 0.3, correctedCategory: "paper" },
      { ...base, category: "glass", confidence: 0.4 },
      { ...base, category: "metal", confidence: 0.8, correctedCategory: "metal" },
    ]);
    const res = await get(admin, "/api/analytics/overview");
    expect(res.body.scans).toMatchObject({ total: 4, lowConfidencePct: 50, correctedPct: 25 });
  });

  it("validates the range and is admin-only", async () => {
    const h = await household("h@test.local");
    expect((await get(h.token, "/api/analytics/overview")).status).toBe(403);
    expect((await get(admin, `/api/analytics/overview?from=${today()}&to=${addDays(today(), -1)}`)).body.code).toBe("bad_range");
    expect((await get(admin, `/api/analytics/overview?from=2020-01-01&to=${today()}`)).body.code).toBe("bad_range");
  });
});

describe("heatmap, alerts, export", () => {
  it("bins pickup locations and can show only missed ones", async () => {
    const h = await household("h@test.local");
    await pickup(h, addDays(today(), -1), "completed", 5, ["plastic"]);
    await pickup(h, addDays(today(), -2), "missed", 5, ["plastic"]);
    await pickup(h, addDays(today(), -3), "cancelled", 5, ["plastic"]);
    const all = (await get(admin, "/api/analytics/heatmap")).body;
    expect(all).toMatchObject({ max: 2, total: 2 });
    expect(all.cells[0]).toEqual({ lat: 28.632, lng: 77.22, count: 2 });
    expect((await get(admin, "/api/analytics/heatmap?status=missed")).body.total).toBe(1);
  });

  it("raises rule-based alerts with recommendations", async () => {
    const h = await household("h@test.local");
    await ctx.db.update((await import("../src/db/schema.js")).areas).set({ slotCapacity: 2 }).where(eq((await import("../src/db/schema.js")).areas.id, areaId));
    const tomorrow = addDays(today(), 1);
    await pickup(h, tomorrow, "scheduled", 5, ["plastic"]);
    await pickup(h, tomorrow, "scheduled", 5, ["paper"]);
    for (let i = 1; i <= 7; i++) for (const s of ["completed", "completed", "missed"] as const) await pickup(h, addDays(today(), -i), s, 5, ["plastic"]);
    await ctx.db.insert(dumpingReports).values({ userId: h.id, lat: 28.6, lng: 77.2, description: "old pile of waste", createdAt: new Date(Date.now() - 72 * 3600_000) });
    await ctx.db.insert(rewardsCatalog).values({ title: "Kit", partner: "P", description: "d", costPoints: 10, stock: 0 });
    const a = (await get(admin, "/api/analytics/alerts")).body.alerts as { id: string; severity: string; recommendation: string }[];
    const ids = a.map((x) => x.id);
    expect(ids).toEqual(
      expect.arrayContaining([`slot:Central:${tomorrow}:morning`, `unplanned:Central:${tomorrow}`, "missed:Central", "reports:old", "stock:Kit"]),
    );
    expect(a.find((x) => x.id === "missed:Central")).toMatchObject({ severity: "high" }); // 33% > 2 x 10%
    expect(a[0].severity).toBe("high");
    expect(a.every((x) => x.recommendation.length > 0)).toBe(true);
  });

  it("flags idle hubs only after the idle window", async () => {
    await ctx.db.insert(hubs).values({ name: "Old Hub", address: "x", lat: 28.6, lng: 77.2, qrSecret: "s", createdAt: new Date(Date.now() - 60 * 86_400_000) });
    await ctx.db.insert(hubs).values({ name: "New Hub", address: "x", lat: 28.6, lng: 77.2, qrSecret: "t" });
    const ids = (await get(admin, "/api/analytics/alerts")).body.alerts.map((x: { id: string }) => x.id);
    expect(ids).toContain("hub:Old Hub");
    expect(ids).not.toContain("hub:New Hub");
  });

  it("exports CSV without personal details and guards against spreadsheet formulas", async () => {
    const h = await household("h@test.local");
    await ctx.db.insert(pickups).values({ userId: h.id, addressId: h.addressId, areaId, date: today(), slot: "morning", categories: ["plastic", "paper"], notes: "=HYPERLINK(evil)" });
    const res = await get(admin, "/api/analytics/export/pickups.csv");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toMatch(/attachment; filename="wastewise-pickups-.*\.csv"/);
    const [header, row] = res.text.replace(/^﻿/, "").trim().split("\r\n");
    expect(header).toBe("id,date,slot,area,status,categories,est_weight_kg,actual_weight_kg,route_id,sorting_verified,completed_at,user_id,is_seed");
    expect(row).toContain(",morning,Central,scheduled,plastic|paper,5,");
    expect(res.text).not.toContain(h.email);
    expect((await get(admin, "/api/analytics/export/users")).status).toBe(400);
    expect(csvCell("=1+1")).toBe("'=1+1");
    expect(csvCell("-12.5")).toBe("-12.5");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(["x", "y"])).toBe("x|y");
  });
});

describe("personal dashboards", () => {
  it("household: weekly activity, upcoming pickups, sorting checks, monthly rank", async () => {
    const h = await household("h@test.local");
    await pickup(h, addDays(today(), 2), "scheduled", 5, ["plastic"]);
    const done = await pickup(h, addDays(today(), -1), "completed", 5, ["plastic"]);
    await ctx.db.update(pickups).set({ sortingVerified: true }).where(eq(pickups.id, done.id));
    await ctx.db.insert(scans).values({ userId: h.id, category: "plastic", group: "recyclable", confidence: 0.9, scores: {}, modelVersion: "m" });
    await request(ctx.app).post("/api/admin/rewards/points/adjust").set("Authorization", `Bearer ${admin}`).send({ userId: h.id, delta: 30, note: "test credit" });
    const res = await get(h.token, "/api/dashboard/me");
    expect(res.status).toBe(200);
    expect(res.body.weeks).toHaveLength(12);
    const totals = res.body.weeks.reduce((a: number, w: { scans: number; pickups: number }) => a + w.scans + w.pickups, 0);
    expect(totals).toBe(2);
    expect(res.body.upcoming).toEqual([expect.objectContaining({ slot: "morning", categories: ["plastic"], address: "Home" })]);
    expect(res.body.sorting).toEqual({ scans: 1, corrected: 0, collectorChecks: 1, sortedRightPct: 100 });
    expect(res.body.monthlyRank).toEqual({ rank: 1, points: 30, of: 1 });
    expect((await get(admin, "/api/dashboard/me")).status).toBe(403);
  });

  it("collector: today's stops and the last 30 days", async () => {
    const c = await createUser(ctx.db, "collector", "c@test.local");
    const ct = await login(ctx.app, c.email, c.password);
    const h = await household("h@test.local");
    const [v] = await ctx.db.insert(vehicles).values({ code: "T1", capacityKg: 1000, depotLat: 28.6, depotLng: 77.2, areaId }).returning();
    const base = { areaId, vehicleId: v.id, collectorId: c.id, algorithm: "t", durationMin: 60, fuelL: 4, co2Kg: 10, baselineFuelL: 5, savingsPct: 10 };
    const [r] = await ctx.db.insert(routes).values({ ...base, date: today(), distanceKm: 10, baselineDistanceKm: 12 }).returning();
    const p1 = await pickup(h, today(), "completed", 7, ["plastic"]);
    const p2 = await pickup(h, today(), "missed", 3, ["paper"]);
    await ctx.db.insert(routeStops).values([
      { routeId: r.id, pickupId: p1.id, seq: 1, status: "completed" },
      { routeId: r.id, pickupId: p2.id, seq: 2, status: "missed" },
    ]);
    const res = await get(ct, "/api/dashboard/collector");
    expect(res.body.today).toEqual({ routes: 1, stops: 2, done: 1, missed: 1, km: 10 });
    expect(res.body.last30).toMatchObject({ routes: 1, stopsCompleted: 1, stopsMissed: 1, completionRate: 50, kgCollected: 7, km: 10, savedKm: 2 });
    expect(res.body.days).toHaveLength(14);
  });
});
