import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let areaId: string;

beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => {
  ({ area: { id: areaId } } = await resetDb(ctx.db));
});

const register = (body: Record<string, unknown>) => request(ctx.app).post("/api/auth/register").send(body);

describe("register", () => {
  it("creates a household account, hashes the password and returns a token", async () => {
    const res = await register({ name: "Asha", email: "Asha@Example.com", password: "greenCity9", areaId });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeTypeOf("string");
    expect(res.body.user).toMatchObject({ name: "Asha", email: "asha@example.com", role: "household", area: { name: "Central" }, level: { name: "Seedling" } });
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.referralCode).toMatch(/^[A-Z2-9]{8}$/);
  });

  it("ignores attempts to self-assign a staff role", async () => {
    const res = await register({ name: "Mallory", email: "m@example.com", password: "greenCity9", role: "admin" });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("household");
  });

  it("rejects duplicate emails case-insensitively", async () => {
    await register({ name: "Asha", email: "asha@example.com", password: "greenCity9" });
    const res = await register({ name: "Asha 2", email: "ASHA@example.com", password: "greenCity9" });
    expect(res.status).toBe(409);
  });

  it("enforces the password policy", async () => {
    expect((await register({ name: "Weak", email: "w@example.com", password: "short" })).status).toBe(400);
    expect((await register({ name: "Weak", email: "w@example.com", password: "onlyletters" })).status).toBe(400);
  });

  it("links a valid referral code and rejects an unknown one", async () => {
    const referrer = (await register({ name: "Ref", email: "ref@example.com", password: "greenCity9" })).body.user;
    const ok = await register({ name: "Friend", email: "f@example.com", password: "greenCity9", referralCode: referrer.referralCode.toLowerCase() });
    expect(ok.status).toBe(201);
    const bad = await register({ name: "Friend2", email: "f2@example.com", password: "greenCity9", referralCode: "ZZZZZZZZ" });
    expect(bad.status).toBe(400);
  });
});

describe("login and sessions", () => {
  it("logs in with correct credentials and returns the profile from /me", async () => {
    await register({ name: "Asha", email: "asha@example.com", password: "greenCity9" });
    const token = await login(ctx.app, "ASHA@example.com", "greenCity9");
    const me = await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("asha@example.com");
  });

  it("gives the same error for a wrong password and an unknown email", async () => {
    await register({ name: "Asha", email: "asha@example.com", password: "greenCity9" });
    const a = await request(ctx.app).post("/api/auth/login").send({ email: "asha@example.com", password: "wrongPass1" });
    const b = await request(ctx.app).post("/api/auth/login").send({ email: "nobody@example.com", password: "wrongPass1" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toBe(b.body.error);
  });

  it("rejects missing, malformed and forged tokens", async () => {
    expect((await request(ctx.app).get("/api/auth/me")).status).toBe(401);
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", "Bearer nonsense")).status).toBe(401);
    const forged = await setupTestApp({ JWT_SECRET: "a-different-Secret-1234567890-abcdefgh" });
    const user = await createUser(ctx.db, "household");
    const otherToken = await login(forged.app, user.email, user.password);
    await forged.pool.end();
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${otherToken}`)).status).toBe(401);
  });

  it("revokes old tokens after a password change", async () => {
    await register({ name: "Asha", email: "asha@example.com", password: "greenCity9" });
    const oldToken = await login(ctx.app, "asha@example.com", "greenCity9");
    const res = await request(ctx.app).post("/api/users/me/password").set("Authorization", `Bearer ${oldToken}`).send({ currentPassword: "greenCity9", newPassword: "cleanerCity10" });
    expect(res.status).toBe(200);
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${oldToken}`)).status).toBe(401);
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${res.body.token}`)).status).toBe(200);
    await login(ctx.app, "asha@example.com", "cleanerCity10");
  });

  it("rate-limits repeated login attempts", async () => {
    const limited = await setupTestApp({ AUTH_RATE_LIMIT: "3" });
    const attempt = () => request(limited.app).post("/api/auth/login").send({ email: "x@example.com", password: "nope12345" });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    expect((await attempt()).status).toBe(429);
    await limited.pool.end();
  });
});

describe("roles", () => {
  it("only admins can list users", async () => {
    const household = await createUser(ctx.db, "household");
    const collector = await createUser(ctx.db, "collector");
    const admin = await createUser(ctx.db, "admin");
    const asHousehold = await login(ctx.app, household.email, household.password);
    const asCollector = await login(ctx.app, collector.email, collector.password);
    const asAdmin = await login(ctx.app, admin.email, admin.password);
    expect((await request(ctx.app).get("/api/users").set("Authorization", `Bearer ${asHousehold}`)).status).toBe(403);
    expect((await request(ctx.app).get("/api/users").set("Authorization", `Bearer ${asCollector}`)).status).toBe(403);
    const list = await request(ctx.app).get("/api/users?role=collector").set("Authorization", `Bearer ${asAdmin}`);
    expect(list.status).toBe(200);
    expect(list.body.users.map((u: { email: string }) => u.email)).toEqual([collector.email]);
  });

  it("a role change takes effect immediately and revokes the old token", async () => {
    const admin = await createUser(ctx.db, "admin");
    const user = await createUser(ctx.db, "household");
    const asAdmin = await login(ctx.app, admin.email, admin.password);
    const asUser = await login(ctx.app, user.email, user.password);
    const res = await request(ctx.app).patch(`/api/users/${user.id}`).set("Authorization", `Bearer ${asAdmin}`).send({ role: "collector" });
    expect(res.body.user.role).toBe("collector");
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${asUser}`)).status).toBe(401);
    const fresh = await login(ctx.app, user.email, user.password);
    expect((await request(ctx.app).get("/api/auth/me").set("Authorization", `Bearer ${fresh}`)).body.user.role).toBe("collector");
  });

  it("deactivated users cannot log in, and admins cannot demote themselves", async () => {
    const admin = await createUser(ctx.db, "admin");
    const user = await createUser(ctx.db, "household");
    const asAdmin = await login(ctx.app, admin.email, admin.password);
    await request(ctx.app).patch(`/api/users/${user.id}`).set("Authorization", `Bearer ${asAdmin}`).send({ isActive: false });
    expect((await request(ctx.app).post("/api/auth/login").send({ email: user.email, password: user.password })).status).toBe(403);
    expect((await request(ctx.app).patch(`/api/users/${admin.id}`).set("Authorization", `Bearer ${asAdmin}`).send({ role: "household" })).status).toBe(400);
  });
});

describe("profile and areas", () => {
  it("lists areas publicly and lets users update their own profile", async () => {
    const areasRes = await request(ctx.app).get("/api/areas");
    expect(areasRes.body.areas.map((a: { name: string }) => a.name)).toEqual(["Central", "East", "North", "South", "West"]);
    const user = await createUser(ctx.db, "household");
    const token = await login(ctx.app, user.email, user.password);
    const res = await request(ctx.app).patch("/api/users/me").set("Authorization", `Bearer ${token}`).send({ name: "New Name", areaId });
    expect(res.body.user).toMatchObject({ name: "New Name", area: { name: "Central" } });
  });
});

describe("malformed requests", () => {
  it("answers broken JSON with 400, not 500", async () => {
    const res = await request(ctx.app).post("/api/auth/login").set("Content-Type", "application/json").send('{"email": "a\u0001');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("bad_json");
  });
});
