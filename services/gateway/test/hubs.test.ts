import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hubMaterials, hubs } from "../src/db/schema.js";
import { isOpen, todaysHours } from "../src/lib/hours.js";
import { distanceM } from "../src/routes/hubs.js";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let token: string;
let admin: string;
const ALWAYS = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: "00:00", close: "23:59" }));
const CP = { lat: 28.6328, lng: 77.2197 }; // Connaught Place

async function addHub(name: string, at: { lat: number; lng: number }, materials: ("plastic" | "glass" | "organic")[], hours = ALWAYS) {
  const [h] = await ctx.db.insert(hubs).values({ name, address: `${name} road`, ...at, hours, qrSecret: `secret-${name}-0123456789` }).returning();
  await ctx.db.insert(hubMaterials).values(materials.map((category) => ({ hubId: h.id, category })));
  return h;
}
const as = (t: string) => ({
  get: (u: string) => request(ctx.app).get(u).set("Authorization", `Bearer ${t}`),
  post: (u: string, b?: object) => request(ctx.app).post(u).set("Authorization", `Bearer ${t}`).send(b),
  patch: (u: string, b: object) => request(ctx.app).patch(u).set("Authorization", `Bearer ${t}`).send(b),
});

beforeAll(async () => {
  ctx = await setupTestApp({ PUBLIC_WEB_URL: "https://ww.example.com" });
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => {
  await resetDb(ctx.db);
  const u = await createUser(ctx.db, "household");
  token = await login(ctx.app, u.email, u.password);
  const a = await createUser(ctx.db, "admin");
  admin = await login(ctx.app, a.email, a.password);
});

describe("opening hours", () => {
  // 15 Dec 2026 is a Tuesday; 10:00 in Delhi is 04:30Z.
  const hours = [{ day: 2, open: "09:00", close: "18:00" }];
  it("is open inside the hours in the app timezone", () => {
    expect(isOpen(hours, "Asia/Kolkata", new Date("2026-12-15T04:30:00Z"))).toBe(true);
    expect(isOpen(hours, "Asia/Kolkata", new Date("2026-12-15T13:00:00Z"))).toBe(false); // 18:30
    expect(isOpen(hours, "Asia/Kolkata", new Date("2026-12-16T04:30:00Z"))).toBe(false); // Wednesday
    expect(todaysHours(hours, "Asia/Kolkata", new Date("2026-12-15T04:30:00Z"))).toBe("09:00–18:00");
  });
});

describe("GET /api/hubs", () => {
  it("is public, filters by material, search and open-now, sorts by distance, and hides QR secrets", async () => {
    await addHub("Near Plastics", { lat: 28.633, lng: 77.22 }, ["plastic"]);
    await addHub("Far Glass", { lat: 28.7, lng: 77.1 }, ["glass", "plastic"]);
    await addHub("Never Open", { lat: 28.634, lng: 77.221 }, ["organic"], []);

    const all = await request(ctx.app).get(`/api/hubs?lat=${CP.lat}&lng=${CP.lng}`);
    expect(all.body.hubs.map((h: { name: string }) => h.name)).toEqual(["Near Plastics", "Never Open", "Far Glass"]);
    expect(all.body.hubs[0].distanceKm).toBeLessThan(0.1);
    expect(JSON.stringify(all.body)).not.toContain("secret-");

    const glass = await request(ctx.app).get("/api/hubs?category=glass");
    expect(glass.body.hubs.map((h: { name: string }) => h.name)).toEqual(["Far Glass"]);
    const search = await request(ctx.app).get("/api/hubs?q=near");
    expect(search.body.hubs).toHaveLength(1);
    const open = await request(ctx.app).get("/api/hubs?openNow=true");
    expect(open.body.hubs.map((h: { name: string }) => h.name)).not.toContain("Never Open");
  });
});

describe("check-in", () => {
  it("geo check-in within 100 m awards points once per hub per day", async () => {
    const h = await addHub("Near Plastics", CP, ["plastic"]);
    const near = { lat: CP.lat + 0.0005, lng: CP.lng }; // ~55 m
    expect(distanceM(CP, near)).toBeLessThan(100);
    const res = await as(token).post(`/api/hubs/${h.id}/check-in`, { ...near, accuracyM: 20 });
    expect(res.status).toBe(201);
    expect(res.body.visit).toMatchObject({ method: "geo" });
    expect(res.body.points).toMatchObject({ awarded: 15 });
    const again = await as(token).post(`/api/hubs/${h.id}/check-in`, near);
    expect(again.body.code).toBe("already_checked_in");
    const today = await as(token).get("/api/hubs/visits/today");
    expect(today.body.hubIds).toEqual([h.id]);
  });

  it("refuses far away or imprecise locations, and closed hubs", async () => {
    const h = await addHub("Near Plastics", CP, ["plastic"]);
    const far = await as(token).post(`/api/hubs/${h.id}/check-in`, { lat: CP.lat + 0.01, lng: CP.lng });
    expect(far.body).toMatchObject({ code: "too_far" });
    expect(far.body.error).toMatch(/1\.1 km away/);
    expect((await as(token).post(`/api/hubs/${h.id}/check-in`, { ...CP, accuracyM: 500 })).body.code).toBe("imprecise_location");
    const closed = await addHub("Closed", CP, ["plastic"], []);
    expect((await as(token).post(`/api/hubs/${closed.id}/check-in`, CP)).body.code).toBe("hub_closed");
  });

  it("QR check-in works anywhere with the right code only", async () => {
    const h = await addHub("QRHub", CP, ["plastic"]);
    expect((await as(token).post(`/api/hubs/${h.id}/check-in`, { code: "wrong-code-123" })).body.code).toBe("bad_code");
    const ok = await as(token).post(`/api/hubs/${h.id}/check-in`, { code: "secret-QRHub-0123456789" });
    expect(ok.body.visit.method).toBe("qr");
  });

  it("respects the daily cap of 3 rewarded visits", async () => {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await addHub(`Hub${i}`, CP, ["plastic"])).id);
    const results = [];
    for (const id of ids) results.push((await as(token).post(`/api/hubs/${id}/check-in`, CP)).body.points);
    expect(results.map((p) => p.awarded)).toEqual([15, 15, 15, 0]);
    expect(results[3].reason).toBe("daily_cap");
  });

  it("only households can check in", async () => {
    const h = await addHub("Near", CP, ["plastic"]);
    expect((await as(admin).post(`/api/hubs/${h.id}/check-in`, CP)).status).toBe(403);
    expect((await request(ctx.app).post(`/api/hubs/${h.id}/check-in`).send(CP)).status).toBe(401);
  });
});

describe("admin", () => {
  it("creates, edits, deactivates hubs and manages the QR code", async () => {
    const body = { name: "New Hub", address: "1, Test Marg", lat: 28.6, lng: 77.2, materials: ["glass", "metal"], hours: [{ day: 1, open: "09:00", close: "17:00" }] };
    expect((await as(token).post("/api/hubs", body)).status).toBe(403);
    const created = await as(admin).post("/api/hubs", body);
    expect(created.status).toBe(201);
    const id = created.body.hub.id;
    expect(created.body.hub.materials).toEqual(["glass", "metal"]);
    expect((await as(admin).post("/api/hubs", { ...body, hours: [{ day: 1, open: "18:00", close: "09:00" }] })).status).toBe(400);

    const edited = await as(admin).patch(`/api/hubs/${id}`, { materials: ["paper"], active: false });
    expect(edited.body.hub).toMatchObject({ materials: ["paper"], active: false });
    expect((await request(ctx.app).get("/api/hubs")).body.hubs).toHaveLength(0); // inactive hidden publicly
    expect((await as(admin).get("/api/hubs/admin/all")).body.hubs).toHaveLength(1);

    const qr = await as(admin).get(`/api/hubs/${id}/qr`);
    expect(qr.body.url).toMatch(new RegExp(`^https://ww\\.example\\.com/hubs/check-in\\?hub=${id}&code=[0-9a-f]{32}$`));
    expect(qr.body.svg).toContain("<svg");
    await as(admin).post(`/api/hubs/${id}/qr/rotate`);
    const qr2 = await as(admin).get(`/api/hubs/${id}/qr`);
    expect(qr2.body.url).not.toBe(qr.body.url);
    expect((await as(token).get(`/api/hubs/${id}/qr`)).status).toBe(403);
  });
});

