import { eq } from "drizzle-orm";
import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { levels, pointsLedger, rewardRules, users } from "../src/db/schema.js";
import { awardPoints, getBalance } from "../src/services/rewards.js";
import { createUser, resetDb, setupTestApp } from "./helpers.js";

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let userId: string;

beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => {
  await ctx.pool.end();
});
beforeEach(async () => {
  await resetDb(ctx.db);
  userId = (await createUser(ctx.db, "household")).id;
});

const award = (trigger: "scan" | "hub_visit" | "referral", sourceId = crypto.randomUUID()) =>
  ctx.db.transaction((tx) => awardPoints(tx, { userId, trigger, sourceType: trigger, sourceId, timezone: "Asia/Kolkata" }));

describe("awardPoints", () => {
  it("awards the points configured in reward_rules and keeps a running balance", async () => {
    const a = await award("scan");
    const b = await award("referral");
    expect(a).toMatchObject({ awarded: 5, balance: 5 });
    expect(b).toMatchObject({ awarded: 50, balance: 55 });
    expect(await getBalance(ctx.db, userId)).toBe(55);
    const rows = await ctx.db.select().from(pointsLedger).where(eq(pointsLedger.userId, userId));
    expect(rows.map((r) => r.balanceAfter).sort((x, y) => x - y)).toEqual([5, 55]);
  });

  it("is idempotent: the same event is never paid twice", async () => {
    const id = crypto.randomUUID();
    expect((await award("scan", id)).awarded).toBe(5);
    expect(await award("scan", id)).toMatchObject({ awarded: 0, reason: "duplicate", balance: 5 });
  });

  it("stops at the daily cap", async () => {
    const results = [];
    for (let i = 0; i < 12; i++) results.push(await award("scan"));
    expect(results.filter((r) => r.awarded > 0)).toHaveLength(10);
    expect(results.at(-1)).toMatchObject({ awarded: 0, reason: "daily_cap", balance: 50 });
  });

  it("follows admin edits to the rules, including switching a rule off", async () => {
    await ctx.db.update(rewardRules).set({ points: 8 }).where(eq(rewardRules.trigger, "scan"));
    expect((await award("scan")).awarded).toBe(8);
    await ctx.db.update(rewardRules).set({ active: false }).where(eq(rewardRules.trigger, "scan"));
    expect(await award("scan")).toMatchObject({ awarded: 0, reason: "rule_inactive" });
  });

  it("levels up from lifetime earned points", async () => {
    await ctx.db.update(rewardRules).set({ points: 300 }).where(eq(rewardRules.trigger, "referral"));
    const result = await award("referral");
    expect(result.levelUp).toEqual({ from: null, to: "Eco-Warrior" });
    const [u] = await ctx.db.select({ level: levels.name }).from(users).innerJoin(levels, eq(levels.id, users.levelId)).where(eq(users.id, userId));
    expect(u.level).toBe("Eco-Warrior");
  });

  it("concurrent awards don't corrupt the balance", async () => {
    await Promise.all(Array.from({ length: 8 }, () => award("scan")));
    const rows = await ctx.db.select().from(pointsLedger).where(eq(pointsLedger.userId, userId));
    expect(rows).toHaveLength(8);
    expect(new Set(rows.map((r) => r.balanceAfter))).toEqual(new Set([5, 10, 15, 20, 25, 30, 35, 40]));
  });
});
