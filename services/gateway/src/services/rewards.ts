import crypto from "node:crypto";
import { and, desc, eq, gt, isNull, lte, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import {
  badges,
  certificates,
  challengeParticipants,
  challenges,
  levels,
  notifications,
  pointsLedger,
  rewardRules,
  rewardTrigger,
  userBadges,
  users,
} from "../db/schema.js";
import { todayIn } from "../lib/dates.js";
import { HttpError } from "../lib/http.js";

export type Trigger = (typeof rewardTrigger.enumValues)[number];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Ledger triggers that spend (or refund) points. They never count as "earned" for levels or leaderboards. */
export const SPEND_TRIGGERS: Trigger[] = ["redemption", "donation"];
/** The user's own actions: these keep a daily streak going. */
const STREAK_TRIGGERS: Trigger[] = ["scan", "hub_visit", "pickup_on_time", "drive_joined"];
/** Triggers after which badges and challenges are re-evaluated. */
const ACTIVITY_TRIGGERS: Trigger[] = ["scan", "scan_verified", "hub_visit", "pickup_on_time", "referral", "dumping_report_verified", "drive_joined"];

export const METRICS = ["scans", "pickups_completed", "hub_visits", "kg_diverted", "referrals"] as const;
export type Metric = (typeof METRICS)[number];

export interface AwardResult {
  awarded: number;
  balance: number;
  /** Why nothing was awarded. */
  reason?: "rule_inactive" | "daily_cap" | "duplicate";
  levelUp?: { from: string | null; to: string };
  newBadges?: { code: string; name: string }[];
  challengesCompleted?: { title: string; points: number }[];
  streakDays?: number;
}

/** Points earned so far (positive entries that aren't refunds). */
export const earnedSql = sql`coalesce(sum(${pointsLedger.delta}) filter (where ${pointsLedger.delta} > 0 and ${pointsLedger.trigger} not in ('redemption', 'donation')), 0)`;

async function lockedBalance(tx: Tx, userId: string) {
  await tx.execute(sql`select 1 from ${users} where ${users.id} = ${userId} for update`);
  return Number((await tx.select({ s: sql<string>`coalesce(sum(${pointsLedger.delta}), 0)` }).from(pointsLedger).where(eq(pointsLedger.userId, userId)))[0].s);
}

/**
 * The single entry point for earning points. Every rewarded action calls this.
 *
 * - The rule (points, daily cap, active) comes from the reward_rules table, so admins can tune it.
 * - Idempotent: the ledger's unique key "<trigger>:<sourceId>:<userId>" means retries never double-pay.
 * - Daily caps count today's rewarded events for this trigger in the app's time zone.
 * - The user row is locked for the transaction, so concurrent awards can't race on the balance.
 * - Levels follow lifetime earned points (spending points never lowers your level).
 * - After the action (even when a daily cap stopped the points) the streak, badges and joined challenges
 *   are updated. Only exact duplicates skip this.
 *
 * Must run inside a transaction together with the action it rewards.
 */
export async function awardPoints(
  tx: Tx,
  opts: { userId: string; trigger: Trigger; sourceType: string; sourceId: string; timezone: string; note?: string; points?: number; hooks?: boolean },
): Promise<AwardResult> {
  const result = await award(tx, opts);
  if (result.reason === "duplicate" || opts.hooks === false) return result;
  if (STREAK_TRIGGERS.includes(opts.trigger)) result.streakDays = await touchStreak(tx, opts.userId, opts.timezone);
  if (ACTIVITY_TRIGGERS.includes(opts.trigger)) {
    const completed = await progressChallenges(tx, opts.userId, opts.timezone);
    if (completed.length) {
      result.challengesCompleted = completed.map((c) => ({ title: c.title, points: c.points }));
      for (const c of completed) {
        result.awarded += c.award.awarded;
        result.balance = c.award.balance;
        result.levelUp = c.award.levelUp ?? result.levelUp;
      }
    }
    const newBadges = await evaluateBadges(tx, opts.userId);
    if (newBadges.length) result.newBadges = newBadges;
  }
  return result;
}

async function award(
  tx: Tx,
  opts: { userId: string; trigger: Trigger; sourceType: string; sourceId: string; timezone: string; note?: string; points?: number },
): Promise<AwardResult> {
  const { userId, trigger, sourceType, sourceId, timezone } = opts;
  const before = await lockedBalance(tx, userId);

  const [rule] = await tx.select().from(rewardRules).where(and(eq(rewardRules.trigger, trigger), eq(rewardRules.active, true)));
  const points = opts.points ?? rule?.points ?? 0;
  if (!rule || points <= 0) return { awarded: 0, balance: before, reason: "rule_inactive" };

  if (rule.dailyCap !== null) {
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(pointsLedger)
      .where(
        and(
          eq(pointsLedger.userId, userId),
          eq(pointsLedger.trigger, trigger),
          sql`${pointsLedger.createdAt} >= (date_trunc('day', now() at time zone ${timezone}) at time zone ${timezone})`,
        ),
      );
    if (n >= rule.dailyCap) return { awarded: 0, balance: before, reason: "daily_cap" };
  }

  const inserted = await tx
    .insert(pointsLedger)
    .values({ userId, delta: points, trigger, sourceType, sourceId, idempotencyKey: `${trigger}:${sourceId}:${userId}`, balanceAfter: before + points, note: opts.note })
    .onConflictDoNothing({ target: pointsLedger.idempotencyKey })
    .returning({ id: pointsLedger.id });
  if (!inserted.length) return { awarded: 0, balance: before, reason: "duplicate" };

  return { awarded: points, balance: before + points, levelUp: await syncLevel(tx, userId) };
}

/**
 * Spends points (redemption or donation). Locks the user, checks the balance and writes a negative ledger
 * entry; the ledger's CHECK (balance_after >= 0) is a second guard against overspending.
 */
export async function spendPoints(tx: Tx, opts: { userId: string; amount: number; trigger: "redemption" | "donation"; sourceType: string; sourceId: string; note?: string }) {
  const before = await lockedBalance(tx, opts.userId);
  if (before < opts.amount) throw new HttpError(400, `You need ${opts.amount} points but have ${before}.`, "insufficient_points");
  await tx.insert(pointsLedger).values({
    userId: opts.userId,
    delta: -opts.amount,
    trigger: opts.trigger,
    sourceType: opts.sourceType,
    sourceId: opts.sourceId,
    idempotencyKey: `${opts.trigger}:${opts.sourceId}:${opts.userId}`,
    balanceAfter: before - opts.amount,
    note: opts.note,
  });
  return before - opts.amount;
}

/** Admin correction or refund. Refunds use the spend trigger so they don't count as earned points. */
export async function adjustPoints(tx: Tx, opts: { userId: string; delta: number; trigger: "admin_adjustment" | "redemption"; key: string; sourceType: string; sourceId: string; note: string }) {
  const before = await lockedBalance(tx, opts.userId);
  if (before + opts.delta < 0) throw new HttpError(400, `That would take the balance below zero (it is ${before}).`, "negative_balance");
  const inserted = await tx
    .insert(pointsLedger)
    .values({ userId: opts.userId, delta: opts.delta, trigger: opts.trigger, sourceType: opts.sourceType, sourceId: opts.sourceId, idempotencyKey: opts.key, balanceAfter: before + opts.delta, note: opts.note })
    .onConflictDoNothing({ target: pointsLedger.idempotencyKey })
    .returning({ id: pointsLedger.id });
  const levelUp = inserted.length && opts.delta > 0 && opts.trigger === "admin_adjustment" ? await syncLevel(tx, opts.userId) : undefined;
  return { balance: inserted.length ? before + opts.delta : before, applied: inserted.length > 0, levelUp };
}

/** Sets the user's level from lifetime earned points; on a level-up issues a certificate and a notification. */
export async function syncLevel(tx: Tx, userId: string): Promise<AwardResult["levelUp"]> {
  const [{ earned }] = await tx.select({ earned: earnedSql }).from(pointsLedger).where(eq(pointsLedger.userId, userId));
  const [target] = await tx.select().from(levels).where(lte(levels.minPoints, Number(earned))).orderBy(desc(levels.minPoints)).limit(1);
  if (!target) return undefined;
  const [current] = await tx
    .select({ levelId: users.levelId, name: levels.name, minPoints: levels.minPoints })
    .from(users)
    .leftJoin(levels, eq(levels.id, users.levelId))
    .where(eq(users.id, userId));
  if (current?.levelId === target.id) return undefined;
  await tx.update(users).set({ levelId: target.id }).where(eq(users.id, userId));
  // Only report upward moves as a "level up" (e.g. an admin lowering thresholds is not celebrated twice).
  const isUp = current?.minPoints == null || target.minPoints > current.minPoints;
  if (!isUp) return undefined;
  if (target.minPoints > 0) {
    await issueCertificate(tx, userId, "level", `Reached the ${target.name} level`);
    await notify(tx, userId, "level_up", `You're now a ${target.name}!`, `New benefits: ${target.benefits.join(", ") || "see your rewards page"}.`, "/rewards");
  }
  return { from: current?.name ?? null, to: target.name };
}

/** Current balance (sum of the append-only ledger). */
export async function getBalance(db: Db | Tx, userId: string): Promise<number> {
  const [{ s }] = await db.select({ s: sql<string>`coalesce(sum(${pointsLedger.delta}), 0)` }).from(pointsLedger).where(eq(pointsLedger.userId, userId));
  return Number(s);
}

/** Consecutive local days with at least one own action. Returns the new streak length. */
async function touchStreak(tx: Tx, userId: string, timezone: string): Promise<number> {
  const today = todayIn(timezone);
  const [row] = await tx
    .update(users)
    .set({
      streakDays: sql`case when ${users.lastActiveDate} = ${today}::date then ${users.streakDays}
                           when ${users.lastActiveDate} = ${today}::date - 1 then ${users.streakDays} + 1
                           else 1 end`,
      lastActiveDate: today,
    })
    .where(eq(users.id, userId))
    .returning({ streakDays: users.streakDays });
  return row.streakDays;
}

/** A streak is only "current" if the last activity was today or yesterday. */
export function currentStreak(streakDays: number, lastActiveDate: string | null, timezone: string): number {
  if (!lastActiveDate) return 0;
  const today = todayIn(timezone);
  const yesterday = new Date(`${today}T00:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  return lastActiveDate >= yesterday.toISOString().slice(0, 10) ? streakDays : 0;
}

/** One SQL expression per metric, optionally limited to a time window. */
function metricSql(metric: Metric, userId: string, from?: Date, to?: Date) {
  const win = (col: string) =>
    sql`${from ? sql`and ${sql.raw(col)} >= ${from.toISOString()}::timestamptz` : sql``} ${to ? sql`and ${sql.raw(col)} < ${to.toISOString()}::timestamptz` : sql``}`;
  switch (metric) {
    case "scans":
      return sql<number>`(select count(*)::float from scans where user_id = ${userId} ${win("created_at")})`;
    case "hub_visits":
      return sql<number>`(select count(*)::float from hub_visits where user_id = ${userId} ${win("created_at")})`;
    case "pickups_completed":
      return sql<number>`(select count(*)::float from pickups where user_id = ${userId} and status = 'completed' ${win("completed_at")})`;
    case "kg_diverted":
      return sql<number>`(select coalesce(sum(coalesce(actual_weight_kg, est_weight_kg)), 0)::float from pickups where user_id = ${userId} and status = 'completed' ${win("completed_at")})`;
    case "referrals":
      return sql<number>`(select count(*)::float from referrals where referrer_id = ${userId} and rewarded_at is not null ${win("rewarded_at")})`;
  }
}

/** All lifetime metrics in one query. */
export async function userMetrics(db: Db | Tx, userId: string): Promise<Record<Metric, number>> {
  const [row] = await db.select(Object.fromEntries(METRICS.map((m) => [m, metricSql(m, userId)])) as Record<Metric, ReturnType<typeof metricSql>>).from(sql`(select 1) as one`);
  // real columns are float4, so round away artefacts like 40.19999694
  return Object.fromEntries(METRICS.map((m) => [m, Math.round(Number(row[m]) * 10) / 10])) as Record<Metric, number>;
}

export async function metricInWindow(db: Db | Tx, userId: string, metric: Metric, from: Date, to: Date): Promise<number> {
  const [row] = await db.select({ v: metricSql(metric, userId, from, to) }).from(sql`(select 1) as one`);
  return Number(row.v);
}

/** Awards badges whose criteria are now met. Each comes with a certificate and a notification. */
export async function evaluateBadges(tx: Tx, userId: string) {
  const owned = tx.select({ id: userBadges.badgeId }).from(userBadges).where(eq(userBadges.userId, userId));
  const candidates = await tx.select().from(badges).where(notInArray(badges.id, owned));
  if (!candidates.length) return [];
  const m = await userMetrics(tx, userId);
  const earned = candidates.filter((b) => (m[b.criteria.metric as Metric] ?? 0) >= b.criteria.gte);
  const out: { code: string; name: string }[] = [];
  for (const b of earned) {
    const ins = await tx.insert(userBadges).values({ userId, badgeId: b.id }).onConflictDoNothing().returning();
    if (!ins.length) continue;
    out.push({ code: b.code, name: b.name });
    await issueCertificate(tx, userId, "badge", `${b.name}: ${b.description}`);
    await notify(tx, userId, "badge", `New badge: ${b.name}`, b.description, "/rewards");
  }
  return out;
}

/**
 * Updates progress of the user's joined, running challenges; completes and rewards those that reach the target.
 * Idempotent (the reward's ledger key is per challenge), so it is also safe to call on join and on read.
 */
export async function progressChallenges(tx: Tx, userId: string, timezone: string) {
  const now = new Date();
  const joined = await tx
    .select({ c: challenges })
    .from(challengeParticipants)
    .innerJoin(challenges, eq(challenges.id, challengeParticipants.challengeId))
    .where(
      and(
        eq(challengeParticipants.userId, userId),
        isNull(challengeParticipants.completedAt),
        eq(challenges.active, true),
        lte(challenges.startsAt, now),
        gt(challenges.endsAt, now),
      ),
    );
  const done = [];
  for (const { c } of joined) {
    const value = await metricInWindow(tx, userId, c.metric as Metric, c.startsAt, c.endsAt);
    const progress = Math.min(Math.floor(value), c.target);
    const complete = value >= c.target;
    await tx
      .update(challengeParticipants)
      .set({ progress, completedAt: complete ? now : null })
      .where(and(eq(challengeParticipants.challengeId, c.id), eq(challengeParticipants.userId, userId)));
    if (complete) {
      const a = await awardPoints(tx, { userId, trigger: "challenge_completed", sourceType: "challenge", sourceId: c.id, timezone, points: c.points, hooks: false, note: c.title });
      await notify(tx, userId, "challenge", `Challenge complete: ${c.title}`, `+${a.awarded} points`, "/rewards");
      done.push({ title: c.title, points: c.points, award: a });
    }
  }
  return done;
}

export async function issueCertificate(tx: Tx | Db, userId: string, kind: "level" | "milestone" | "badge", title: string) {
  // Short, unambiguous, hard to guess: WW-XXXX-XXXX-XXXX (no 0/O/1/I).
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const chars = Array.from(crypto.randomBytes(12), (b) => alphabet[b % 32]).join("");
  const verificationId = `WW-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  await tx.insert(certificates).values({ userId, kind, title, verificationId });
  return verificationId;
}

export async function notify(tx: Tx | Db, userId: string, type: string, title: string, body: string, link?: string) {
  await tx.insert(notifications).values({ userId, type, title, body, link });
}
