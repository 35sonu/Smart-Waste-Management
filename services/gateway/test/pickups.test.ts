import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { areas, notifications, pickups } from "../src/db/schema.js";
import { addDays, todayIn } from "../src/lib/dates.js";
import { runSchedulingJob } from "../src/services/scheduling.js";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let token: string;
let addressId: string;
const TZ = "Asia/Kolkata";
// Days ahead, so slots are always open regardless of the time the tests run.
const day = (n: number) => addDays(todayIn(TZ), n);

const as = (t: string) => ({
  get: (url: string) => request(ctx.app).get(url).set("Authorization", `Bearer ${t}`),
  post: (url: string, body?: object) => request(ctx.app).post(url).set("Authorization", `Bearer ${t}`).send(body),
  patch: (url: string, body: object) => request(ctx.app).patch(url).set("Authorization", `Bearer ${t}`).send(body),
  del: (url: string) => request(ctx.app).delete(url).set("Authorization", `Bearer ${t}`),
});
const book = (t: string, over: object = {}) =>
  as(t).post("/api/pickups", { addressId, date: day(3), slot: "morning", categories: ["plastic", "paper"], ...over });

async function household(email: string) {
  const u = await createUser(ctx.db, "household", email);
  const t = await login(ctx.app, u.email, u.password);
  const res = await as(t).post("/api/addresses", { label: "Home", line1: "12, Janpath, New Delhi", lat: 28.625, lng: 77.218 });
  return { token: t, addressId: res.body.address.id as string };
}

beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => {
  await resetDb(ctx.db);
  ({ token, addressId } = await household("h1@test.local"));
});

describe("addresses", () => {
  it("assigns the nearest service area and makes the first address the default", async () => {
    const { body } = await as(token).get("/api/addresses");
    expect(body.addresses).toEqual([expect.objectContaining({ line1: "12, Janpath, New Delhi", isDefault: true, area: expect.objectContaining({ name: "Central" }) })]);
    const north = await as(token).post("/api/addresses", { label: "Office", line1: "Raj Niwas Marg, Civil Lines", lat: 28.68, lng: 77.222, isDefault: true });
    expect(north.body.address.area.name).toBe("North");
    expect(north.body.addresses.filter((a: { isDefault: boolean }) => a.isDefault)).toHaveLength(1);
  });

  it("can't delete an address that has pickups, and nobody else can touch it", async () => {
    await book(token);
    expect((await as(token).del(`/api/addresses/${addressId}`)).status).toBe(409);
    const other = await household("h2@test.local");
    expect((await as(other.token).patch(`/api/addresses/${addressId}`, { label: "Mine" })).status).toBe(404);
  });
});

describe("one-off pickups", () => {
  it("books, lists, reschedules and cancels", async () => {
    const res = await book(token, { notes: "Gate 2" });
    expect(res.status).toBe(201);
    expect(res.body.pickup).toMatchObject({ date: day(3), slot: "morning", status: "scheduled", categories: ["plastic", "paper"], canCancel: true, area: { name: "Central" } });
    const id = res.body.pickup.id;

    const moved = await as(token).post(`/api/pickups/${id}/reschedule`, { date: day(4), slot: "evening" });
    expect(moved.body.pickup).toMatchObject({ date: day(4), slot: "evening" });

    const upcoming = await as(token).get("/api/pickups");
    expect(upcoming.body.pickups.map((p: { id: string }) => p.id)).toEqual([id]);

    expect((await as(token).post(`/api/pickups/${id}/cancel`)).body.pickup.status).toBe("cancelled");
    expect((await as(token).get("/api/pickups")).body.total).toBe(0);
    expect((await as(token).get("/api/pickups?when=past")).body.pickups[0].status).toBe("cancelled");
  });

  it("refuses duplicates, past or closed slots, and dates beyond the window", async () => {
    await book(token);
    expect((await book(token)).body.code).toBe("duplicate_pickup");
    expect((await book(token, { date: day(-1) })).body.code).toBe("slot_closed");
    expect((await book(token, { date: day(31) })).body.code).toBe("too_far");
    expect((await book(token, { categories: [] })).status).toBe(400);
  });

  it("enforces slot capacity, also under concurrent bookings", async () => {
    await ctx.db.update(areas).set({ slotCapacity: 2 });
    const people = await Promise.all(["a", "b", "c", "d"].map((x) => household(`${x}@test.local`)));
    const results = await Promise.all(people.map((p) => as(p.token).post("/api/pickups", { addressId: p.addressId, date: day(5), slot: "afternoon", categories: ["organic"] })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe("slot_full");

    const slots = await as(token).get(`/api/pickups/slots?addressId=${addressId}`);
    const d5 = slots.body.days.find((d: { date: string }) => d.date === day(5));
    expect(d5.slots.find((s: { slot: string }) => s.slot === "afternoon").remaining).toBe(0);
    expect(d5.slots.find((s: { slot: string }) => s.slot === "morning").remaining).toBe(2);
    expect(slots.body.days).toHaveLength(31);
  });

  it("cancelling frees the place", async () => {
    await ctx.db.update(areas).set({ slotCapacity: 1 });
    const id = (await book(token)).body.pickup.id;
    const other = await household("h2@test.local");
    const blocked = await as(other.token).post("/api/pickups", { addressId: other.addressId, date: day(3), slot: "morning", categories: ["glass"] });
    expect(blocked.status).toBe(409);
    await as(token).post(`/api/pickups/${id}/cancel`);
    const ok = await as(other.token).post("/api/pickups", { addressId: other.addressId, date: day(3), slot: "morning", categories: ["glass"] });
    expect(ok.status).toBe(201);
  });

  it("other households can't see, cancel or move my pickups", async () => {
    const id = (await book(token)).body.pickup.id;
    const other = await household("h2@test.local");
    expect((await as(other.token).post(`/api/pickups/${id}/cancel`)).status).toBe(404);
    expect((await as(other.token).get("/api/pickups")).body.total).toBe(0);
    expect((await as(other.token).get(`/api/pickups/slots?addressId=${addressId}`)).status).toBe(404);
  });
});

describe("recurring pickups", () => {
  it("books the next 4 weeks now and extends later without recreating cancelled or moved ones", async () => {
    const res = await as(token).post("/api/pickups/schedules", { addressId, slot: "evening", frequency: "weekly", startDate: day(1), categories: ["organic"] });
    expect(res.status).toBe(201);
    expect(res.body.booked).toEqual([day(1), day(8), day(15), day(22), day(29)].filter((d) => d <= day(28)));
    const list = (await as(token).get("/api/pickups")).body.pickups;
    const [first, second] = list;
    await as(token).post(`/api/pickups/${first.id}/cancel`);
    await as(token).post(`/api/pickups/${second.id}/reschedule`, { date: addDays(second.date, 1), slot: "evening" });

    const before = (await ctx.db.select().from(pickups)).length;
    await runSchedulingJob(ctx.db, TZ);
    expect((await ctx.db.select().from(pickups)).length).toBe(before); // nothing recreated

    // A week later the job adds exactly one new occurrence at the end of the horizon.
    await runSchedulingJob(ctx.db, TZ, new Date(Date.now() + 7 * 86_400_000));
    expect((await ctx.db.select().from(pickups)).length).toBe(before + 1);

    const schedules = (await as(token).get("/api/pickups/schedules")).body.schedules;
    expect(schedules).toEqual([expect.objectContaining({ frequency: "weekly", slot: "evening", nextDate: second.date > day(8) ? day(8) : expect.any(String) })]);
  });

  it("skips full slots, notifies the household, and stopping cancels upcoming ones", async () => {
    await ctx.db.update(areas).set({ slotCapacity: 1 });
    const other = await household("h2@test.local");
    await as(other.token).post("/api/pickups", { addressId: other.addressId, date: day(8), slot: "morning", categories: ["paper"] });

    const res = await as(token).post("/api/pickups/schedules", { addressId, slot: "morning", frequency: "weekly", startDate: day(1), categories: ["paper"] });
    expect(res.body.skippedFull).toEqual([day(8)]);
    const notes = await ctx.db.select().from(notifications);
    expect(notes).toEqual([expect.objectContaining({ type: "pickup_slot_full" })]);

    const stop = await as(token).del(`/api/pickups/schedules/${res.body.schedule.id}`);
    expect(stop.body.cancelledPickups).toBe(res.body.booked.length);
    expect((await as(token).get("/api/pickups")).body.total).toBe(0);
    expect((await as(token).get("/api/pickups/schedules")).body.schedules).toEqual([]);
  });

  it("sends one reminder the day before", async () => {
    await book(token, { date: day(1) });
    await runSchedulingJob(ctx.db, TZ);
    await runSchedulingJob(ctx.db, TZ);
    const notes = await ctx.db.select().from(notifications).where(eq(notifications.type, "pickup_reminder"));
    expect(notes).toHaveLength(1);
  });
});

describe("staff day view", () => {
  it("lists a day's pickups with locations for admins and collectors only", async () => {
    await book(token);
    expect((await as(token).get(`/api/pickups/day?date=${day(3)}`)).status).toBe(403);
    const collector = await createUser(ctx.db, "collector");
    const ct = await login(ctx.app, collector.email, collector.password);
    const res = await as(ct).get(`/api/pickups/day?date=${day(3)}`);
    expect(res.body.pickups).toEqual([expect.objectContaining({ address: "12, Janpath, New Delhi", lat: 28.625, area: "Central" })]);
    expect(res.body.totals[0]).toEqual({ slot: "morning", pickups: 1, estWeightKg: 5 });
  });
});
