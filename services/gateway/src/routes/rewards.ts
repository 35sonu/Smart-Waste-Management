import crypto from "node:crypto";
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import {
  areas,
  badges,
  certificates,
  challengeParticipants,
  challenges,
  communityProjects,
  donations,
  levels,
  pickups,
  pointsLedger,
  redemptions,
  referrals,
  rewardRules,
  rewardsCatalog,
  userBadges,
  users,
} from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import type { Category } from "../services/classifier.js";
import { currentStreak, earnedSql, getBalance, progressChallenges, metricInWindow, spendPoints, userMetrics, type Metric } from "../services/rewards.js";
import { getSetting } from "../services/settings.js";

const requestId = z.string().uuid().optional();
const PERIODS = ["weekly", "monthly", "all"] as const;

/** "Asha Verma" -> "Asha V." on public boards. */
export const publicName = (name: string) => {
  const [first, ...rest] = name.trim().split(/\s+/);
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
};

export function rewardsRouter(ctx: AppContext) {
  const { db, config } = ctx;
  const tz = config.APP_TIMEZONE;
  const router = Router();
  const auth = requireAuth(ctx);
  const household = [auth, requireRole("household")];

  const levelOf = async (userId: string) => {
    const [{ earned }] = await db.select({ earned: earnedSql }).from(pointsLedger).where(eq(pointsLedger.userId, userId));
    const all = await db.select().from(levels).orderBy(asc(levels.minPoints));
    const e = Number(earned);
    const current = [...all].reverse().find((l) => l.minPoints <= e) ?? all[0];
    const next = all.find((l) => l.minPoints > e) ?? null;
    return { earned: e, current, next, all };
  };

  /** Personal kg diverted (weight split evenly over a pickup's categories) and CO2e avoided from the settings factors. */
  const impactOf = async (userId: string) => {
    const rows = await db
      .select({ categories: pickups.categories, kg: sql<number>`coalesce(${pickups.actualWeightKg}, ${pickups.estWeightKg})` })
      .from(pickups)
      .where(and(eq(pickups.userId, userId), eq(pickups.status, "completed")));
    const factors = await getSetting<Record<Category, number>>(db, "co2e_kg_per_kg", { plastic: 1, paper: 2.9, glass: 0.3, metal: 4.4, organic: 0.6, other: 0 });
    const byCategory: Partial<Record<Category, number>> = {};
    for (const r of rows) for (const c of r.categories) byCategory[c] = (byCategory[c] ?? 0) + Number(r.kg) / r.categories.length;
    const kg = Object.values(byCategory).reduce((a, b) => a + b, 0);
    const co2 = Object.entries(byCategory).reduce((a, [c, v]) => a + v * (factors[c as Category] ?? 0), 0);
    const round = (n: number) => Math.round(n * 10) / 10;
    return {
      kgDiverted: round(kg),
      co2eAvoidedKg: round(co2),
      byCategory: Object.fromEntries(Object.entries(byCategory).map(([c, v]) => [c, round(v)])),
      factors,
      note: "Approximate: weight is split evenly between a pickup's waste types; factors are editable averages.",
    };
  };

  /* ---------------------------------------------------------------- wallet */

  /** Everything the rewards page needs in one call. */
  router.get("/me", auth, async (req, res) => {
    const userId = req.user!.id;
    const [[u], lvl, metrics, impact, allBadges, owned, ledger, rules] = await Promise.all([
      db.select({ streakDays: users.streakDays, lastActiveDate: users.lastActiveDate }).from(users).where(eq(users.id, userId)),
      levelOf(userId),
      userMetrics(db, userId),
      impactOf(userId),
      db.select().from(badges).orderBy(asc(badges.createdAt), asc(badges.code)),
      db.select().from(userBadges).where(eq(userBadges.userId, userId)),
      db.select().from(pointsLedger).where(eq(pointsLedger.userId, userId)).orderBy(desc(pointsLedger.createdAt)).limit(10),
      db.select({ trigger: rewardRules.trigger, points: rewardRules.points, dailyCap: rewardRules.dailyCap, description: rewardRules.description }).from(rewardRules).where(eq(rewardRules.active, true)).orderBy(desc(rewardRules.points)),
    ]);
    const balance = await getBalance(db, userId); // entries can share a timestamp, so sum instead of taking the last balance_after
    const ownedAt = new Map(owned.map((o) => [o.badgeId, o.awardedAt]));
    const span = lvl.next ? lvl.next.minPoints - lvl.current.minPoints : 0;
    res.json({
      balance,
      earned: lvl.earned,
      level: { id: lvl.current.id, name: lvl.current.name, minPoints: lvl.current.minPoints, benefits: lvl.current.benefits },
      nextLevel: lvl.next && {
        name: lvl.next.name,
        minPoints: lvl.next.minPoints,
        pointsToGo: lvl.next.minPoints - lvl.earned,
        progressPct: Math.round(((lvl.earned - lvl.current.minPoints) / span) * 100),
        benefits: lvl.next.benefits,
      },
      levels: lvl.all.map((l) => ({ name: l.name, minPoints: l.minPoints, benefits: l.benefits })),
      streakDays: currentStreak(u.streakDays, u.lastActiveDate, tz),
      metrics,
      impact,
      badges: allBadges.map((b) => ({
        code: b.code,
        name: b.name,
        description: b.description,
        icon: b.icon,
        earnedAt: ownedAt.get(b.id) ?? null,
        progress: { current: Math.round(Math.min(metrics[b.criteria.metric as Metric] ?? 0, b.criteria.gte) * 10) / 10, target: b.criteria.gte },
      })),
      recent: ledger.map((l) => ({ id: l.id, delta: l.delta, trigger: l.trigger, note: l.note, createdAt: l.createdAt })),
      howToEarn: rules.filter((r) => r.points > 0),
    });
  });

  router.get("/ledger", auth, async (req, res) => {
    const q = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }).parse(req.query);
    const where = eq(pointsLedger.userId, req.user!.id);
    const [rows, [{ total }]] = await Promise.all([
      db
        .select({ id: pointsLedger.id, delta: pointsLedger.delta, trigger: pointsLedger.trigger, note: pointsLedger.note, balanceAfter: pointsLedger.balanceAfter, createdAt: pointsLedger.createdAt, isSeed: pointsLedger.isSeed })
        .from(pointsLedger)
        .where(where)
        .orderBy(desc(pointsLedger.createdAt))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db.select({ total: sql<number>`count(*)::int` }).from(pointsLedger).where(where),
    ]);
    res.json({ entries: rows, total, page: q.page, pageSize: q.pageSize });
  });

  /* ---------------------------------------------------------------- leaderboard */

  /** Earned points (spending excluded) by households in the period; top 20 plus the caller's own rank. */
  router.get("/leaderboard", auth, async (req, res) => {
    const q = z.object({ period: z.enum(PERIODS).default("weekly"), areaId: z.string().uuid().optional() }).parse(req.query);
    const since =
      q.period === "all"
        ? sql`'-infinity'::timestamptz`
        : sql`(date_trunc(${q.period === "weekly" ? "week" : "month"}, now() at time zone ${tz}) at time zone ${tz})`;
    const { rows } = await db.execute<{ id: string; name: string; area: string | null; level: string | null; points: number; rank: number }>(sql`
      with totals as (
        select u.id, u.name, a.name as area, l.name as level,
               coalesce(sum(p.delta) filter (where p.delta > 0 and p.trigger not in ('redemption', 'donation') and p.created_at >= ${since}), 0)::int as points
        from ${users} u
        left join ${pointsLedger} p on p.user_id = u.id
        left join ${areas} a on a.id = u.area_id
        left join ${levels} l on l.id = u.level_id
        where u.role = 'household' and u.is_active ${q.areaId ? sql`and u.area_id = ${q.areaId}` : sql``}
        group by u.id, a.name, l.name
      )
      select *, rank() over (order by points desc)::int as rank from totals where points > 0 order by points desc, name limit 200`);
    const me = rows.find((r) => r.id === req.user!.id);
    res.json({
      period: q.period,
      entries: rows.slice(0, 20).map((r) => ({ rank: r.rank, name: publicName(r.name), area: r.area, level: r.level, points: r.points, isYou: r.id === req.user!.id })),
      you: me ? { rank: me.rank, points: me.points } : null,
      participants: rows.length,
    });
  });

  /* ---------------------------------------------------------------- catalog and redemption */

  router.get("/catalog", auth, async (req, res) => {
    const now = new Date();
    const lvl = await levelOf(req.user!.id);
    const [{ balance }] = await db.select({ balance: sql<number>`coalesce(sum(${pointsLedger.delta}), 0)::int` }).from(pointsLedger).where(eq(pointsLedger.userId, req.user!.id));
    const rows = await db
      .select({ item: rewardsCatalog, minLevel: { name: levels.name, minPoints: levels.minPoints } })
      .from(rewardsCatalog)
      .leftJoin(levels, eq(levels.id, rewardsCatalog.minLevelId))
      .where(and(eq(rewardsCatalog.active, true), or(isNull(rewardsCatalog.expiresAt), gt(rewardsCatalog.expiresAt, now))))
      .orderBy(asc(rewardsCatalog.costPoints));
    res.json({
      balance,
      items: rows.map(({ item, minLevel }) => {
        const levelLocked = minLevel?.minPoints != null && lvl.earned < minLevel.minPoints;
        return {
          id: item.id,
          title: item.title,
          partner: item.partner,
          description: item.description,
          kind: item.kind,
          costPoints: item.costPoints,
          stock: item.stock,
          expiresAt: item.expiresAt,
          minLevel: minLevel?.name ?? null,
          isSeed: item.isSeed,
          canRedeem: !levelLocked && item.stock > 0 && balance >= item.costPoints,
          blockedBy: levelLocked ? "level" : item.stock <= 0 ? "stock" : balance < item.costPoints ? "points" : null,
        };
      }),
    });
  });

  /**
   * Atomic redemption: locks the catalog row, checks active/expiry/level/stock, decrements stock, spends points
   * and issues a coupon, all in one transaction. A client-generated requestId makes double-clicks safe.
   */
  router.post("/catalog/:id/redeem", ...household, async (req, res) => {
    const itemId = z.string().uuid().parse(req.params.id);
    const { requestId: rid } = z.object({ requestId }).parse(req.body ?? {});
    const userId = req.user!.id;
    const redemptionId = rid ?? crypto.randomUUID();
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(redemptions).where(eq(redemptions.id, redemptionId));
      if (existing) {
        if (existing.userId !== userId) throw new HttpError(409, "Duplicate request id", "bad_request_id");
        return { redemption: existing, replay: true };
      }
      const [item] = await tx.select().from(rewardsCatalog).where(eq(rewardsCatalog.id, itemId)).for("update");
      if (!item || !item.active) throw new HttpError(404, "Reward not found");
      if (item.expiresAt && item.expiresAt <= new Date()) throw new HttpError(409, "This reward has expired", "expired");
      if (item.stock <= 0) throw new HttpError(409, "This reward is out of stock", "out_of_stock");
      if (item.minLevelId) {
        const [need] = await tx.select().from(levels).where(eq(levels.id, item.minLevelId));
        const [{ earned }] = await tx.select({ earned: earnedSql }).from(pointsLedger).where(eq(pointsLedger.userId, userId));
        if (need && Number(earned) < need.minPoints) throw new HttpError(403, `This reward unlocks at the ${need.name} level`, "level_locked");
      }
      await tx.update(rewardsCatalog).set({ stock: sql`${rewardsCatalog.stock} - 1` }).where(eq(rewardsCatalog.id, item.id));
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const couponCode = `WW-${Array.from(crypto.randomBytes(10), (b) => alphabet[b % 32]).join("")}`;
      const [redemption] = await tx.insert(redemptions).values({ id: redemptionId, userId, rewardId: item.id, costPoints: item.costPoints, couponCode }).returning();
      await spendPoints(tx, { userId, amount: item.costPoints, trigger: "redemption", sourceType: "redemption", sourceId: redemption.id, note: item.title });
      return { redemption, replay: false };
    });
    const [item] = await db.select({ title: rewardsCatalog.title, partner: rewardsCatalog.partner, expiresAt: rewardsCatalog.expiresAt }).from(rewardsCatalog).where(eq(rewardsCatalog.id, itemId));
    const [{ balance }] = await db.select({ balance: sql<number>`coalesce(sum(${pointsLedger.delta}), 0)::int` }).from(pointsLedger).where(eq(pointsLedger.userId, userId));
    res.status(result.replay ? 200 : 201).json({
      redemption: { id: result.redemption.id, couponCode: result.redemption.couponCode, costPoints: result.redemption.costPoints, status: result.redemption.status, createdAt: result.redemption.createdAt, reward: item },
      balance,
    });
  });

  router.get("/redemptions", auth, async (req, res) => {
    const rows = await db
      .select({
        id: redemptions.id,
        couponCode: redemptions.couponCode,
        costPoints: redemptions.costPoints,
        status: redemptions.status,
        createdAt: redemptions.createdAt,
        reward: { title: rewardsCatalog.title, partner: rewardsCatalog.partner, expiresAt: rewardsCatalog.expiresAt },
      })
      .from(redemptions)
      .innerJoin(rewardsCatalog, eq(rewardsCatalog.id, redemptions.rewardId))
      .where(eq(redemptions.userId, req.user!.id))
      .orderBy(desc(redemptions.createdAt));
    const now = new Date();
    res.json({ redemptions: rows.map((r) => ({ ...r, status: r.status === "issued" && r.reward.expiresAt && r.reward.expiresAt < now ? "expired" : r.status })) });
  });

  /* ---------------------------------------------------------------- donations */

  router.get("/projects", auth, async (req, res) => {
    const rows = await db
      .select({
        id: communityProjects.id,
        title: communityProjects.title,
        description: communityProjects.description,
        goalPoints: communityProjects.goalPoints,
        raisedPoints: communityProjects.raisedPoints,
        isSeed: communityProjects.isSeed,
        donors: sql<number>`(select count(distinct user_id)::int from ${donations} d where d.project_id = "community_projects"."id")`,
        yours: sql<number>`(select coalesce(sum(points), 0)::int from ${donations} d where d.project_id = "community_projects"."id" and d.user_id = ${req.user!.id})`,
      })
      .from(communityProjects)
      .where(eq(communityProjects.active, true))
      .orderBy(asc(communityProjects.createdAt), asc(communityProjects.title));
    res.json({ projects: rows });
  });

  /** Donate points to a project. Capped at what the project still needs; the goal counter updates in the same transaction. */
  router.post("/projects/:id/donate", ...household, async (req, res) => {
    const projectId = z.string().uuid().parse(req.params.id);
    const b = z.object({ points: z.number().int().min(10, "Donate at least 10 points").max(100_000), requestId }).parse(req.body);
    const donationId = b.requestId ?? crypto.randomUUID();
    const out = await db.transaction(async (tx) => {
      const [dup] = await tx.select().from(donations).where(eq(donations.id, donationId));
      if (dup) return dup;
      const [p] = await tx.select().from(communityProjects).where(eq(communityProjects.id, projectId)).for("update");
      if (!p || !p.active) throw new HttpError(404, "Project not found");
      const remaining = p.goalPoints - p.raisedPoints;
      if (remaining <= 0) throw new HttpError(409, "This project has reached its goal. Thank you!", "goal_reached");
      const points = Math.min(b.points, remaining);
      const [d] = await tx.insert(donations).values({ id: donationId, projectId, userId: req.user!.id, points }).returning();
      await spendPoints(tx, { userId: req.user!.id, amount: points, trigger: "donation", sourceType: "donation", sourceId: d.id, note: p.title });
      await tx.update(communityProjects).set({ raisedPoints: sql`${communityProjects.raisedPoints} + ${points}` }).where(eq(communityProjects.id, projectId));
      return d;
    });
    const [p] = await db.select().from(communityProjects).where(eq(communityProjects.id, projectId));
    const [{ balance }] = await db.select({ balance: sql<number>`coalesce(sum(${pointsLedger.delta}), 0)::int` }).from(pointsLedger).where(eq(pointsLedger.userId, req.user!.id));
    res.status(201).json({ donated: out.points, project: { id: p.id, raisedPoints: p.raisedPoints, goalPoints: p.goalPoints }, balance });
  });

  /* ---------------------------------------------------------------- challenges */

  router.get("/challenges", auth, async (req, res) => {
    // Settle first: someone may have met a target before joining, or before this code existed.
    if (req.user!.role === "household") await db.transaction((tx) => progressChallenges(tx, req.user!.id, tz));
    const now = new Date();
    const rows = await db
      .select({ c: challenges, joinedAt: challengeParticipants.joinedAt, completedAt: challengeParticipants.completedAt })
      .from(challenges)
      .leftJoin(challengeParticipants, and(eq(challengeParticipants.challengeId, challenges.id), eq(challengeParticipants.userId, req.user!.id)))
      .where(and(eq(challenges.active, true), lte(challenges.startsAt, now), gt(challenges.endsAt, now)))
      .orderBy(asc(challenges.endsAt));
    const out = [];
    for (const r of rows) {
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(challengeParticipants).where(eq(challengeParticipants.challengeId, r.c.id));
      // Progress is computed live from the activity tables, so it's always current.
      const value = r.joinedAt ? await metricInWindow(db, req.user!.id, r.c.metric as Metric, r.c.startsAt, r.c.endsAt) : 0;
      out.push({
        id: r.c.id,
        title: r.c.title,
        description: r.c.description,
        period: r.c.period,
        metric: r.c.metric,
        target: r.c.target,
        points: r.c.points,
        endsAt: r.c.endsAt,
        participants: n,
        joined: Boolean(r.joinedAt),
        progress: Math.min(Math.floor(value), r.c.target),
        completedAt: r.completedAt,
        isSeed: r.c.isSeed,
      });
    }
    res.json({ challenges: out });
  });

  router.post("/challenges/:id/join", ...household, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const now = new Date();
    const [c] = await db.select().from(challenges).where(and(eq(challenges.id, id), eq(challenges.active, true), lte(challenges.startsAt, now), gt(challenges.endsAt, now)));
    if (!c) throw new HttpError(404, "Challenge not found or not running");
    const completed = await db.transaction(async (tx) => {
      await tx.insert(challengeParticipants).values({ challengeId: id, userId: req.user!.id }).onConflictDoNothing();
      return progressChallenges(tx, req.user!.id, tz); // activity before joining counts
    });
    res.status(201).json({ joined: true, completed: completed.map((c) => ({ title: c.title, points: c.award.awarded })) });
  });

  /* ---------------------------------------------------------------- referrals */

  router.get("/referrals", auth, async (req, res) => {
    const [me] = await db.select({ code: users.referralCode }).from(users).where(eq(users.id, req.user!.id));
    const rows = await db
      .select({ name: users.name, joinedAt: referrals.createdAt, rewardedAt: referrals.rewardedAt })
      .from(referrals)
      .innerJoin(users, eq(users.id, referrals.refereeId))
      .where(eq(referrals.referrerId, req.user!.id))
      .orderBy(desc(referrals.createdAt));
    const [rule] = await db.select({ points: rewardRules.points }).from(rewardRules).where(eq(rewardRules.trigger, "referral"));
    res.json({
      code: me.code,
      link: `${config.PUBLIC_WEB_URL.replace(/\/$/, "")}/register?ref=${me.code}`,
      pointsPerReferral: rule?.points ?? 0,
      referred: rows.map((r) => ({ name: publicName(r.name), joinedAt: r.joinedAt, status: r.rewardedAt ? "rewarded" : "waiting_for_first_pickup" })),
    });
  });

  /* ---------------------------------------------------------------- certificates */

  router.get("/certificates", auth, async (req, res) => {
    const rows = await db.select().from(certificates).where(eq(certificates.userId, req.user!.id)).orderBy(desc(certificates.issuedAt));
    res.json({ certificates: rows.map(({ userId: _u, ...c }) => c) });
  });

  /** Public: anyone can check a certificate by its verification ID. Shows only what's printed on it. */
  router.get("/certificates/verify/:verificationId", async (req, res) => {
    const vid = z.string().trim().toUpperCase().regex(/^WW-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/, "Not a valid verification ID").parse(req.params.verificationId);
    const [c] = await db
      .select({ title: certificates.title, kind: certificates.kind, issuedAt: certificates.issuedAt, verificationId: certificates.verificationId, name: users.name })
      .from(certificates)
      .innerJoin(users, eq(users.id, certificates.userId))
      .where(eq(certificates.verificationId, vid));
    if (!c) throw new HttpError(404, "No certificate has this verification ID", "not_found");
    res.json({ certificate: c });
  });

  return router;
}
