import crypto from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { badges, challenges, communityProjects, levels, redemptions, rewardRules, rewardsCatalog, rewardTrigger, users } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { adjustPoints, METRICS, notify } from "../services/rewards.js";

const nonEmpty = <T extends z.ZodRawShape>(shape: T) => z.object(shape).partial().refine((x) => Object.keys(x).length > 0, "Nothing to update");

const ruleBody = { points: z.number().int().min(0).max(10_000), dailyCap: z.number().int().min(1).max(100).nullable(), description: z.string().trim().min(3).max(200), active: z.boolean() };
const levelBody = { name: z.string().trim().min(2).max(40), minPoints: z.number().int().min(0).max(1_000_000), benefits: z.array(z.string().trim().min(2).max(100)).max(10) };
const badgeBody = {
  code: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "Use lowercase letters, digits and _"),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(5).max(200),
  icon: z.string().trim().min(2).max(30),
  criteria: z.object({ metric: z.enum(METRICS), gte: z.number().min(1).max(1_000_000) }),
};
const catalogBody = {
  title: z.string().trim().min(3).max(120),
  partner: z.string().trim().min(2).max(120),
  description: z.string().trim().min(5).max(500),
  kind: z.enum(["coupon", "discount", "eco_store"]),
  costPoints: z.number().int().min(1).max(1_000_000),
  stock: z.number().int().min(0).max(1_000_000),
  expiresAt: z.coerce.date().nullable(),
  minLevelId: z.string().uuid().nullable(),
  active: z.boolean(),
};
const projectBody = { title: z.string().trim().min(5).max(120), description: z.string().trim().min(10).max(500), goalPoints: z.number().int().min(100).max(10_000_000), active: z.boolean() };
const challengeBody = {
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(5).max(500),
  period: z.enum(["weekly", "monthly"]),
  metric: z.enum(METRICS),
  target: z.number().int().min(1).max(100_000),
  points: z.number().int().min(1).max(100_000),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  active: z.boolean(),
};

/** Admin: everything about rewards is data, editable here (rules, levels, badges, catalog, projects, challenges). */
export function adminRewardsRouter(ctx: AppContext) {
  const { db } = ctx;
  const router = Router();
  router.use(requireAuth(ctx), requireRole("admin"));
  const one = <T>(rows: T[], what: string) => {
    if (!rows[0]) throw new HttpError(404, `${what} not found`);
    return rows[0];
  };
  const uniqueGuard = async <T>(p: Promise<T>, msg: string) => {
    try {
      return await p;
    } catch (e) {
      if ((e as { code?: string }).code === "23505" || (e as { cause?: { code?: string } }).cause?.code === "23505") throw new HttpError(409, msg, "duplicate");
      throw e;
    }
  };

  /* rules */
  /** Point rules: points per action and daily limits. */
  router.get("/rules", async (_req, res) => res.json({ rules: await db.select().from(rewardRules).orderBy(asc(rewardRules.trigger)) }));
  /** Change a point rule. */
  router.patch("/rules/:trigger", async (req, res) => {
    const trigger = z.enum(rewardTrigger.enumValues).parse(req.params.trigger);
    const b = nonEmpty(ruleBody).parse(req.body);
    res.json({ rule: one(await db.update(rewardRules).set(b).where(eq(rewardRules.trigger, trigger)).returning(), "Rule") });
  });

  /* levels (thresholds by lifetime earned points; users move on their next award) */
  /** Levels and their thresholds. */
  router.get("/levels", async (_req, res) => res.json({ levels: await db.select().from(levels).orderBy(asc(levels.minPoints)) }));
  /** Add a level. */
  router.post("/levels", async (req, res) => {
    const b = z.object(levelBody).parse(req.body);
    res.status(201).json({ level: (await uniqueGuard(db.insert(levels).values(b).returning(), "A level with this name or threshold exists"))[0] });
  });
  /** Edit a level. */
  router.patch("/levels/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = nonEmpty(levelBody).parse(req.body);
    res.json({ level: one(await uniqueGuard(db.update(levels).set(b).where(eq(levels.id, id)).returning(), "A level with this name or threshold exists"), "Level") });
  });

  /* badges */
  /** Badges and their criteria. */
  router.get("/badges", async (_req, res) => {
    const rows = await db
      .select({ b: badges, holders: sql<number>`(select count(*)::int from user_badges ub where ub.badge_id = "badges"."id")` })
      .from(badges)
      .orderBy(asc(badges.createdAt));
    res.json({ badges: rows.map((r) => ({ ...r.b, holders: r.holders })) });
  });
  /** Add a badge. */
  router.post("/badges", async (req, res) => {
    const b = z.object(badgeBody).parse(req.body);
    res.status(201).json({ badge: (await uniqueGuard(db.insert(badges).values(b).returning(), "A badge with this code exists"))[0] });
  });
  /** Edit a badge. */
  router.patch("/badges/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = nonEmpty(badgeBody).parse(req.body);
    res.json({ badge: one(await uniqueGuard(db.update(badges).set(b).where(eq(badges.id, id)).returning(), "A badge with this code exists"), "Badge") });
  });

  /* catalog */
  /** The rewards catalog, including hidden items. */
  router.get("/catalog", async (_req, res) => {
    const rows = await db
      .select({ item: rewardsCatalog, redeemed: sql<number>`(select count(*)::int from redemptions r where r.reward_id = "rewards_catalog"."id")` })
      .from(rewardsCatalog)
      .orderBy(asc(rewardsCatalog.costPoints));
    res.json({ items: rows.map((r) => ({ ...r.item, redeemed: r.redeemed })) });
  });
  /** Add a reward. */
  router.post("/catalog", async (req, res) => {
    const b = z.object(catalogBody).parse(req.body);
    res.status(201).json({ item: (await db.insert(rewardsCatalog).values(b).returning())[0] });
  });
  /** Edit a reward's cost, stock or visibility. */
  router.patch("/catalog/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = nonEmpty(catalogBody).parse(req.body);
    res.json({ item: one(await db.update(rewardsCatalog).set(b).where(eq(rewardsCatalog.id, id)).returning(), "Reward") });
  });

  /* redemptions: mark used, or cancel and refund */
  /** All redemptions, filterable by status. */
  router.get("/redemptions", async (_req, res) => {
    const rows = await db
      .select({ r: redemptions, user: users.name, email: users.email, reward: rewardsCatalog.title })
      .from(redemptions)
      .innerJoin(users, eq(users.id, redemptions.userId))
      .innerJoin(rewardsCatalog, eq(rewardsCatalog.id, redemptions.rewardId))
      .orderBy(desc(redemptions.createdAt))
      .limit(200);
    res.json({ redemptions: rows.map((x) => ({ ...x.r, user: x.user, email: x.email, reward: x.reward })) });
  });
  /** Mark a coupon used, or cancel it with a points refund. */
  router.patch("/redemptions/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { status } = z.object({ status: z.enum(["used", "cancelled"]) }).parse(req.body);
    const out = await db.transaction(async (tx) => {
      const [r] = await tx.select().from(redemptions).where(eq(redemptions.id, id)).for("update");
      if (!r) throw new HttpError(404, "Redemption not found");
      if (r.status !== "issued") throw new HttpError(409, `This coupon is already ${r.status}`, "not_issued");
      await tx.update(redemptions).set({ status }).where(eq(redemptions.id, id));
      if (status === "cancelled") {
        await tx.update(rewardsCatalog).set({ stock: sql`${rewardsCatalog.stock} + 1` }).where(eq(rewardsCatalog.id, r.rewardId));
        await adjustPoints(tx, { userId: r.userId, delta: r.costPoints, trigger: "redemption", key: `refund:${r.id}:${r.userId}`, sourceType: "redemption_refund", sourceId: r.id, note: "Coupon cancelled, points refunded" });
        await notify(tx, r.userId, "redemption_cancelled", "A coupon was cancelled", `${r.costPoints} points were returned to your wallet.`, "/rewards");
      }
      return { id, status };
    });
    res.json(out);
  });

  /* community projects */
  /** Community projects. */
  router.get("/projects", async (_req, res) => res.json({ projects: await db.select().from(communityProjects).orderBy(asc(communityProjects.createdAt)) }));
  /** Add a community project. */
  router.post("/projects", async (req, res) => {
    const b = z.object(projectBody).parse(req.body);
    res.status(201).json({ project: (await db.insert(communityProjects).values(b).returning())[0] });
  });
  /** Edit a project. */
  router.patch("/projects/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = nonEmpty(projectBody).parse(req.body);
    res.json({ project: one(await db.update(communityProjects).set(b).where(eq(communityProjects.id, id)).returning(), "Project") });
  });

  /* challenges */
  /** Challenges. */
  router.get("/challenges", async (_req, res) => {
    const rows = await db
      .select({
        c: challenges,
        participants: sql<number>`(select count(*)::int from challenge_participants p where p.challenge_id = "challenges"."id")`,
        completed: sql<number>`(select count(*)::int from challenge_participants p where p.challenge_id = "challenges"."id" and p.completed_at is not null)`,
      })
      .from(challenges)
      .orderBy(desc(challenges.startsAt));
    res.json({ challenges: rows.map((r) => ({ ...r.c, participants: r.participants, completed: r.completed })) });
  });
  /** Add a challenge. */
  router.post("/challenges", async (req, res) => {
    const b = z
      .object(challengeBody)
      .refine((x) => x.endsAt > x.startsAt, { message: "End must be after start", path: ["endsAt"] })
      .parse(req.body);
    res.status(201).json({ challenge: (await db.insert(challenges).values(b).returning())[0] });
  });
  /** Edit a challenge. */
  router.patch("/challenges/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = nonEmpty(challengeBody).parse(req.body);
    res.json({ challenge: one(await db.update(challenges).set(b).where(eq(challenges.id, id)).returning(), "Challenge") });
  });

  /* manual points correction (anti-abuse or goodwill), always with a reason */
  /** Adjust a user's points with a reason (recorded in the ledger). */
  router.post("/points/adjust", async (req, res) => {
    const b = z.object({ userId: z.string().uuid(), delta: z.number().int().min(-100_000).max(100_000).refine((d) => d !== 0, "Must not be 0"), note: z.string().trim().min(5, "Give a reason").max(200) }).parse(req.body);
    const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, b.userId));
    if (!u) throw new HttpError(404, "User not found");
    const adjId = crypto.randomUUID();
    const out = await db.transaction((tx) =>
      adjustPoints(tx, { userId: b.userId, delta: b.delta, trigger: "admin_adjustment", key: `admin_adjustment:${adjId}:${b.userId}`, sourceType: "admin", sourceId: req.user!.id, note: b.note }),
    );
    res.status(201).json({ balance: out.balance });
  });

  return router;
}
