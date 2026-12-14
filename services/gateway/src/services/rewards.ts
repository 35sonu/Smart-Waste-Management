import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { levels, pointsLedger, rewardRules, rewardTrigger, users } from "../db/schema.js";

export type Trigger = (typeof rewardTrigger.enumValues)[number];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface AwardResult {
  awarded: number;
  balance: number;
  /** Why nothing was awarded. */
  reason?: "rule_inactive" | "daily_cap" | "duplicate";
  levelUp?: { from: string | null; to: string };
}

/**
 * The single entry point for earning points. Every rewarded action calls this.
 *
 * - The rule (points, daily cap, active) comes from the reward_rules table, so admins can tune it.
 * - Idempotent: the ledger's unique key "<trigger>:<sourceId>:<userId>" means retries never double-pay.
 * - Daily caps count today's rewarded events for this trigger in the app's time zone.
 * - The user row is locked for the transaction, so concurrent awards can't race on the balance.
 * - Levels follow lifetime earned points (spending points never lowers your level).
 *
 * Must run inside a transaction together with the action it rewards.
 */
export async function awardPoints(
  tx: Tx,
  opts: { userId: string; trigger: Trigger; sourceType: string; sourceId: string; timezone: string; note?: string; points?: number },
): Promise<AwardResult> {
  const { userId, trigger, sourceType, sourceId, timezone } = opts;
  await tx.execute(sql`select 1 from ${users} where ${users.id} = ${userId} for update`);
  const balance = async () =>
    Number((await tx.select({ s: sql<string>`coalesce(sum(${pointsLedger.delta}), 0)` }).from(pointsLedger).where(eq(pointsLedger.userId, userId)))[0].s);

  const [rule] = await tx.select().from(rewardRules).where(and(eq(rewardRules.trigger, trigger), eq(rewardRules.active, true)));
  const points = opts.points ?? rule?.points ?? 0;
  if (!rule || points <= 0) return { awarded: 0, balance: await balance(), reason: "rule_inactive" };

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
    if (n >= rule.dailyCap) return { awarded: 0, balance: await balance(), reason: "daily_cap" };
  }

  const before = await balance();
  const inserted = await tx
    .insert(pointsLedger)
    .values({
      userId,
      delta: points,
      trigger,
      sourceType,
      sourceId,
      idempotencyKey: `${trigger}:${sourceId}:${userId}`,
      balanceAfter: before + points,
      note: opts.note,
    })
    .onConflictDoNothing({ target: pointsLedger.idempotencyKey })
    .returning({ id: pointsLedger.id });
  if (!inserted.length) return { awarded: 0, balance: before, reason: "duplicate" };

  return { awarded: points, balance: before + points, levelUp: await syncLevel(tx, userId) };
}

/** Sets the user's level from lifetime earned points; returns the change if there was one. */
export async function syncLevel(tx: Tx, userId: string): Promise<AwardResult["levelUp"]> {
  const [{ earned }] = await tx
    .select({ earned: sql<string>`coalesce(sum(${pointsLedger.delta}) filter (where ${pointsLedger.delta} > 0), 0)` })
    .from(pointsLedger)
    .where(eq(pointsLedger.userId, userId));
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
  return isUp ? { from: current?.name ?? null, to: target.name } : undefined;
}

/** Current balance (sum of the append-only ledger). */
export async function getBalance(db: Db | Tx, userId: string): Promise<number> {
  const [{ s }] = await db.select({ s: sql<string>`coalesce(sum(${pointsLedger.delta}), 0)` }).from(pointsLedger).where(eq(pointsLedger.userId, userId));
  return Number(s);
}

