import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { certificates, drives, hubMaterials, hubs, levels, notifications, rewardsCatalog, users } from "../src/db/schema.js";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let admin: string;
let areaId: string;
const ALWAYS = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: "00:00", close: "23:59" }));
const CP = { lat: 28.6328, lng: 77.2197 };

const as = (t: string) => ({
  get: (u: string) => request(ctx.app).get(u).set("Authorization", `Bearer ${t}`),
  post: (u: string, b?: object) => request(ctx.app).post(u).set("Authorization", `Bearer ${t}`).send(b),
  patch: (u: string, b: object) => request(ctx.app).patch(u).set("Authorization", `Bearer ${t}`).send(b),
  del: (u: string) => request(ctx.app).delete(u).set("Authorization", `Bearer ${t}`),
});
async function household(email: string, name = "Asha Verma") {
  const u = await createUser(ctx.db, "household", email);
  await ctx.db.update(users).set({ name, areaId }).where(eq(users.id, u.id));
  return { id: u.id, token: await login(ctx.app, u.email, u.password) };
}
const give = (userId: string, delta: number) => as(admin).post("/api/admin/rewards/points/adjust", { userId, delta, note: "test credit" });
async function hubsN(n: number) {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const [h] = await ctx.db.insert(hubs).values({ name: `Hub ${i}`, address: "x road", ...CP, hours: ALWAYS, qrSecret: `s${i}-0123456789abcdef` }).returning();
    await ctx.db.insert(hubMaterials).values({ hubId: h.id, category: "plastic" });
    ids.push(h.id);
  }
  return ids;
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

describe("activity side effects", () => {
  it("hub visits build a streak, earn a badge with a verifiable certificate and a notification", async () => {
    const h = await household("h@test.local");
    for (const id of await hubsN(3)) await as(h.token).post(`/api/hubs/${id}/check-in`, CP);
    const me = (await as(h.token).get("/api/rewards/me")).body;
    expect(me).toMatchObject({ balance: 45, earned: 45, streakDays: 1, metrics: { hub_visits: 3 } });
    expect(me.badges.find((b: { code: string }) => b.code === "hub_hopper")).toMatchObject({ earnedAt: expect.any(String), progress: { current: 3, target: 3 } });
    expect(me.badges.find((b: { code: string }) => b.code === "reliable").earnedAt).toBeNull();

    const certs = (await as(h.token).get("/api/rewards/certificates")).body.certificates;
    expect(certs).toEqual([expect.objectContaining({ kind: "badge", verificationId: expect.stringMatching(/^WW-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/) })]);
    const verify = await request(ctx.app).get(`/api/rewards/certificates/verify/${certs[0].verificationId.toLowerCase()}`);
    expect(verify.body.certificate).toMatchObject({ name: "Asha Verma", kind: "badge" });
    expect((await request(ctx.app).get("/api/rewards/certificates/verify/WW-AAAA-AAAA-AAAA")).status).toBe(404);

    const notes = (await as(h.token).get("/api/notifications")).body;
    expect(notes.unread).toBe(1);
    expect(notes.notifications[0].title).toBe("New badge: Hub Hopper");
    expect((await as(h.token).post("/api/notifications/read-all")).body.unread).toBe(0);
  });

  it("levels up with a certificate; spending never lowers earned points or the level", async () => {
    const h = await household("h@test.local");
    await give(h.id, 300);
    const me = (await as(h.token).get("/api/rewards/me")).body;
    expect(me.level.name).toBe("Eco-Warrior");
    expect(me.nextLevel).toMatchObject({ name: "Green Champion", pointsToGo: 450, progressPct: 10 });
    expect((await ctx.db.select().from(certificates)).map((c) => c.kind)).toEqual(["level"]);

    const [item] = await ctx.db.insert(rewardsCatalog).values({ title: "Bottle", partner: "P", description: "A bottle", costPoints: 200, stock: 5 }).returning();
    await as(h.token).post(`/api/rewards/catalog/${item.id}/redeem`, {});
    const after = (await as(h.token).get("/api/rewards/me")).body;
    expect(after).toMatchObject({ balance: 100, earned: 300, level: { name: "Eco-Warrior" } });
  });

  it("completes a joined challenge and pays its points once", async () => {
    const h = await household("h@test.local");
    const now = Date.now();
    const c = await as(admin).post("/api/admin/rewards/challenges", {
      title: "Two hub visits",
      description: "Visit two hubs",
      period: "weekly",
      metric: "hub_visits",
      target: 2,
      points: 40,
      startsAt: new Date(now - 3600_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
      active: true,
    });
    expect(c.status).toBe(201);
    const [a, b, d] = await hubsN(3);
    await as(h.token).post(`/api/hubs/${a}/check-in`, CP); // before joining: still counts in the window
    expect((await as(h.token).get("/api/rewards/challenges")).body.challenges[0]).toMatchObject({ joined: false, progress: 0 });
    await as(h.token).post(`/api/rewards/challenges/${c.body.challenge.id}/join`);
    expect((await as(h.token).get("/api/rewards/challenges")).body.challenges[0]).toMatchObject({ joined: true, progress: 1, participants: 1 });
    const res = await as(h.token).post(`/api/hubs/${b}/check-in`, CP);
    expect(res.body.points.awarded).toBe(15 + 40);
    await as(h.token).post(`/api/hubs/${d}/check-in`, CP);
    expect((await as(h.token).get("/api/rewards/me")).body.balance).toBe(15 * 3 + 40);
    expect((await as(h.token).get("/api/rewards/challenges")).body.challenges[0].completedAt).not.toBeNull();
  });

  it("completes immediately when the target was already met before joining", async () => {
    const h = await household("h@test.local");
    const now = Date.now();
    const c = await as(admin).post("/api/admin/rewards/challenges", {
      title: "One hub visit",
      description: "Visit a hub",
      period: "weekly",
      metric: "hub_visits",
      target: 1,
      points: 30,
      startsAt: new Date(now - 3600_000).toISOString(),
      endsAt: new Date(now + 86_400_000).toISOString(),
      active: true,
    });
    const [hub] = await hubsN(1);
    await as(h.token).post(`/api/hubs/${hub}/check-in`, CP);
    const join = await as(h.token).post(`/api/rewards/challenges/${c.body.challenge.id}/join`);
    expect(join.body.completed).toEqual([{ title: "One hub visit", points: 30 }]);
    await as(h.token).post(`/api/rewards/challenges/${c.body.challenge.id}/join`); // again: no double pay
    await as(h.token).get("/api/rewards/challenges");
    expect((await as(h.token).get("/api/rewards/me")).body.balance).toBe(15 + 30);
  });
});

describe("redemption", () => {
  it("checks points, level and stock atomically; replays are safe; admins can cancel with a refund", async () => {
    const h = await household("h@test.local");
    const [item] = await ctx.db.insert(rewardsCatalog).values({ title: "Metro pass", partner: "Transit", description: "One day", costPoints: 60, stock: 1 }).returning();
    expect((await as(h.token).post(`/api/rewards/catalog/${item.id}/redeem`, {})).body.code).toBe("insufficient_points");
    await give(h.id, 100);
    const rid = crypto.randomUUID();
    const ok = await as(h.token).post(`/api/rewards/catalog/${item.id}/redeem`, { requestId: rid });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ balance: 40, redemption: { couponCode: expect.stringMatching(/^WW-[A-Z2-9]{10}$/), status: "issued" } });
    const replay = await as(h.token).post(`/api/rewards/catalog/${item.id}/redeem`, { requestId: rid });
    expect(replay.status).toBe(200);
    expect(replay.body.redemption.couponCode).toBe(ok.body.redemption.couponCode);
    expect(replay.body.balance).toBe(40);

    const other = await household("o@test.local");
    await give(other.id, 100);
    expect((await as(other.token).post(`/api/rewards/catalog/${item.id}/redeem`, {})).body.code).toBe("out_of_stock");

    const cancel = await as(admin).patch(`/api/admin/rewards/redemptions/${ok.body.redemption.id}`, { status: "cancelled" });
    expect(cancel.body.status).toBe("cancelled");
    expect((await as(h.token).get("/api/rewards/me")).body).toMatchObject({ balance: 100, earned: 100 });
    expect((await as(other.token).post(`/api/rewards/catalog/${item.id}/redeem`, {})).status).toBe(201); // stock returned
  });

  it("never overspends under concurrent redemptions and respects level locks", async () => {
    const h = await household("h@test.local");
    await give(h.id, 100);
    const [item] = await ctx.db.insert(rewardsCatalog).values({ title: "Kit", partner: "P", description: "Kit", costPoints: 60, stock: 10 }).returning();
    const results = await Promise.all([1, 2, 3].map(() => as(h.token).post(`/api/rewards/catalog/${item.id}/redeem`, {})));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400]);
    expect((await as(h.token).get("/api/rewards/me")).body.balance).toBe(40);

    const [hero] = await ctx.db.select().from(levels).where(eq(levels.name, "Zero Waste Hero"));
    const [locked] = await ctx.db.insert(rewardsCatalog).values({ title: "Vip", partner: "P", description: "Vip", costPoints: 10, stock: 10, minLevelId: hero.id }).returning();
    expect((await as(h.token).post(`/api/rewards/catalog/${locked.id}/redeem`, {})).body.code).toBe("level_locked");
    const cat = (await as(h.token).get("/api/rewards/catalog")).body.items.find((i: { id: string }) => i.id === locked.id);
    expect(cat).toMatchObject({ canRedeem: false, blockedBy: "level", minLevel: "Zero Waste Hero" });
  });
});

describe("donations, leaderboard, referrals", () => {
  it("donations are capped at the remaining goal", async () => {
    const h = await household("h@test.local");
    await give(h.id, 500);
    const p = await as(admin).post("/api/admin/rewards/projects", { title: "Trees for Delhi", description: "Plant native saplings", goalPoints: 100, active: true });
    const d = await as(h.token).post(`/api/rewards/projects/${p.body.project.id}/donate`, { points: 150 });
    expect(d.body).toMatchObject({ donated: 100, balance: 400, project: { raisedPoints: 100, goalPoints: 100 } });
    expect((await as(h.token).post(`/api/rewards/projects/${p.body.project.id}/donate`, { points: 10 })).body.code).toBe("goal_reached");
    expect((await as(h.token).get("/api/rewards/projects")).body.projects[0]).toMatchObject({ donors: 1, yours: 100 });
  });

  it("ranks households by earned points with short public names and your own rank", async () => {
    const a = await household("a@test.local", "Asha Verma");
    const b = await household("b@test.local", "Ravi Kumar Singh");
    await createUser(ctx.db, "collector", "c@test.local");
    await give(a.id, 50);
    await give(b.id, 80);
    const lb = (await as(a.token).get("/api/rewards/leaderboard?period=weekly")).body;
    expect(lb.entries.map((e: { name: string; points: number }) => [e.name, e.points])).toEqual([
      ["Ravi S.", 80],
      ["Asha V.", 50],
    ]);
    expect(lb.you).toEqual({ rank: 2, points: 50 });
    expect(lb.entries[1].isYou).toBe(true);
    expect((await as(a.token).get(`/api/rewards/leaderboard?period=all&areaId=${crypto.randomUUID()}`)).body.entries).toEqual([]);
  });

  it("shows the referral link and who joined", async () => {
    const h = await household("h@test.local");
    const ref = (await as(h.token).get("/api/rewards/referrals")).body;
    expect(ref.link).toMatch(/\/register\?ref=[A-Z0-9]{8}$/);
    await request(ctx.app).post("/api/auth/register").send({ name: "New Person", email: "new@test.local", password: "Passw0rd!x", referralCode: ref.code });
    expect((await as(h.token).get("/api/rewards/referrals")).body.referred).toEqual([expect.objectContaining({ name: "New P.", status: "waiting_for_first_pickup" })]);
  });
});

describe("community", () => {
  it("dumping reports go through admin review; verifying pays once", async () => {
    const h = await household("h@test.local");
    const r = await request(ctx.app)
      .post("/api/community/reports")
      .set("Authorization", `Bearer ${h.token}`)
      .field("lat", "28.63")
      .field("lng", "77.22")
      .field("description", "Construction debris on the footpath");
    expect(r.status).toBe(201);
    expect(r.body.report).toMatchObject({ status: "pending", area: "Central", photoUrl: null });
    expect((await as(h.token).get("/api/community/reports")).status).toBe(403);
    const queue = (await as(admin).get("/api/community/reports")).body.reports;
    expect(queue).toHaveLength(1);
    const rev = await as(admin).post(`/api/community/reports/${queue[0].id}/review`, { decision: "verified" });
    expect(rev.body).toEqual({ status: "verified", pointsAwarded: 30 });
    expect((await as(admin).post(`/api/community/reports/${queue[0].id}/review`, { decision: "rejected" })).body.code).toBe("already_reviewed");
    expect((await as(h.token).get("/api/community/reports/mine")).body.reports[0].status).toBe("verified");
    const notes = await ctx.db.select().from(notifications).where(eq(notifications.userId, h.id));
    expect(notes.map((n) => n.type)).toContain("report_verified");
  });

  it("limits pending reports per household", async () => {
    const h = await household("h@test.local");
    const send = () =>
      request(ctx.app).post("/api/community/reports").set("Authorization", `Bearer ${h.token}`).field("lat", "28.63").field("lng", "77.22").field("description", "Garbage pile behind the market");
    for (let i = 0; i < 5; i++) expect((await send()).status).toBe(201);
    expect((await send()).body.code).toBe("too_many_pending");
  });

  it("drives: join before the start, attendance pays once", async () => {
    const h = await household("h@test.local");
    const created = await as(admin).post("/api/community/drives", { title: "Lodhi Garden walk", description: "Family-friendly litter pick", startsAt: new Date(Date.now() + 86_400_000).toISOString(), lat: 28.593, lng: 77.22 });
    expect(created.status).toBe(201);
    const id = created.body.drive.id;
    await as(h.token).post(`/api/community/drives/${id}/join`);
    expect((await as(h.token).get("/api/community/drives")).body.drives[0]).toMatchObject({ joined: true, participants: 1, upcoming: true });
    expect((await as(admin).post(`/api/community/drives/${id}/attendance`, { userIds: [h.id] })).body.code).toBe("not_started");
    await ctx.db.update(drives).set({ startsAt: new Date(Date.now() - 3600_000) }).where(eq(drives.id, id));
    expect((await as(h.token).post(`/api/community/drives/${id}/join`)).body.code).toBe("drive_started");
    expect((await as(admin).post(`/api/community/drives/${id}/attendance`, { userIds: [h.id] })).body).toEqual({ marked: 1, pointsAwarded: 25 });
    expect((await as(admin).post(`/api/community/drives/${id}/attendance`, { userIds: [h.id] })).body.pointsAwarded).toBe(0);
  });
});

describe("admin", () => {
  it("edits rules, levels and badges; non-admins can't", async () => {
    const h = await household("h@test.local");
    expect((await as(h.token).get("/api/admin/rewards/rules")).status).toBe(403);
    expect((await as(admin).patch("/api/admin/rewards/rules/hub_visit", { points: 20 })).body.rule.points).toBe(20);
    expect((await as(admin).post("/api/admin/rewards/levels", { name: "Seedling", minPoints: 5, benefits: [] })).body.code).toBe("duplicate");
    const badge = await as(admin).post("/api/admin/rewards/badges", { code: "visit_1", name: "First Visit", description: "Visited a hub", icon: "map-pin", criteria: { metric: "hub_visits", gte: 1 } });
    expect(badge.status).toBe(201);
    const [hub] = await hubsN(1);
    const res = await as(h.token).post(`/api/hubs/${hub}/check-in`, CP);
    expect(res.body.points.awarded).toBe(20);
    expect((await as(h.token).get("/api/rewards/me")).body.badges.find((b: { code: string }) => b.code === "visit_1").earnedAt).not.toBeNull();
  });
});
