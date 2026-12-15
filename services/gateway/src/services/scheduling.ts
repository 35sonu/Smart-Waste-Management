import { and, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { addresses, areas, notifications, pickups, pickupSchedules } from "../db/schema.js";
import { addDays, addMonths, todayIn, zonedInstant } from "../lib/dates.js";
import { HttpError } from "../lib/http.js";
import { getSetting } from "./settings.js";

export const SLOTS = ["morning", "afternoon", "evening"] as const;
export type Slot = (typeof SLOTS)[number];
export type Frequency = "weekly" | "biweekly" | "monthly";
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** How far ahead households can book, and how far ahead recurring pickups are created. */
export const BOOKING_WINDOW_DAYS = 30;
export const SCHEDULE_HORIZON_DAYS = 28;

export const SLOT_LABEL: Record<Slot, string> = { morning: "Morning (8–11)", afternoon: "Afternoon (13–16)", evening: "Evening (17–20)" };

export interface SlotRules {
  timezone: string;
  startHours: Record<Slot, number>;
  cutoffHours: number;
}

export async function slotRules(db: Db, timezone: string): Promise<SlotRules> {
  return {
    timezone,
    startHours: await getSetting(db, "slot_start_hours", { morning: 8, afternoon: 13, evening: 17 }),
    cutoffHours: await getSetting(db, "cancel_cutoff_hours", 2),
  };
}

/** A slot can be booked, cancelled or moved until `cutoffHours` before it starts. */
export function slotIsOpen(date: string, slot: Slot, rules: SlotRules, now = new Date()): boolean {
  const start = zonedInstant(date, rules.startHours[slot], rules.timezone);
  return start.getTime() - rules.cutoffHours * 3_600_000 > now.getTime();
}

/** Dates of a recurring schedule from `startDate`, within [from, to]. Monthly keeps the start's day of month. */
export function occurrences(s: { startDate: string; endDate?: string | null; frequency: Frequency }, from: string, to: string): string[] {
  const out: string[] = [];
  const last = s.endDate && s.endDate < to ? s.endDate : to;
  const day = Number(s.startDate.slice(8, 10));
  for (let i = 0; i < 1000; i++) {
    const d = s.frequency === "monthly" ? addMonths(s.startDate, i, day) : addDays(s.startDate, i * (s.frequency === "weekly" ? 7 : 14));
    if (d > last) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/** Active (not cancelled) pickups per date and slot in an area. */
export async function bookedCounts(db: Db | Tx, areaId: string, from: string, to: string) {
  const rows = await db
    .select({ date: pickups.date, slot: pickups.slot, n: sql<number>`count(*)::int` })
    .from(pickups)
    .where(and(eq(pickups.areaId, areaId), gte(pickups.date, from), lte(pickups.date, to), ne(pickups.status, "cancelled")))
    .groupBy(pickups.date, pickups.slot);
  return new Map(rows.map((r) => [`${r.date}|${r.slot}`, r.n]));
}

/**
 * Takes a capacity lock on (area, date, slot) for the rest of the transaction and checks there is room.
 * The advisory lock serialises concurrent bookings for the same slot, so two people can't take the last place.
 */
export async function reserveSlot(tx: Tx, areaId: string, date: string, slot: Slot, excludePickupId?: string): Promise<boolean> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${areaId}|${date}|${slot}`}))`);
  const [area] = await tx.select({ capacity: areas.slotCapacity }).from(areas).where(eq(areas.id, areaId));
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(pickups)
    .where(
      and(
        eq(pickups.areaId, areaId),
        eq(pickups.date, date),
        eq(pickups.slot, slot),
        ne(pickups.status, "cancelled"),
        excludePickupId ? ne(pickups.id, excludePickupId) : undefined,
      ),
    );
  return n < (area?.capacity ?? 0);
}

/** Throws a friendly error if the household already has an active pickup at that address, date and slot. */
export async function assertNoDuplicate(tx: Tx, addressId: string, date: string, slot: Slot, excludePickupId?: string) {
  const [dup] = await tx
    .select({ id: pickups.id })
    .from(pickups)
    .where(
      and(
        eq(pickups.addressId, addressId),
        eq(pickups.date, date),
        eq(pickups.slot, slot),
        inArray(pickups.status, ["scheduled", "assigned", "en_route"]),
        excludePickupId ? ne(pickups.id, excludePickupId) : undefined,
      ),
    );
  if (dup) throw new HttpError(409, "You already have a pickup booked at this address in that slot", "duplicate_pickup");
}

export interface MaterialiseResult {
  created: string[];
  skippedFull: string[];
}

/**
 * Creates the pickups of one recurring schedule up to the horizon. Safe to re-run: it starts after
 * materialised_through, and (schedule_id, date) is unique. Occurrences whose slot is full or already closed are
 * skipped; full ones are reported so the household can book another slot.
 */
export async function materialiseSchedule(db: Db, scheduleId: string, rules: SlotRules, now = new Date()): Promise<MaterialiseResult> {
  const result: MaterialiseResult = { created: [], skippedFull: [] };
  const [s] = await db.select().from(pickupSchedules).where(eq(pickupSchedules.id, scheduleId));
  if (!s || !s.active) return result;
  const today = todayIn(rules.timezone, now);
  const horizon = addDays(today, SCHEDULE_HORIZON_DAYS);
  // Only dates after the high-water mark: occurrences the household cancelled or moved are never recreated.
  const from = s.materialisedThrough && s.materialisedThrough >= today ? addDays(s.materialisedThrough, 1) : today;
  const [addr] = await db.select({ areaId: addresses.areaId }).from(addresses).where(eq(addresses.id, s.addressId));
  if (!addr) return result;

  for (const date of occurrences(s, from, horizon)) {
    if (!slotIsOpen(date, s.slot, rules, now)) continue;
    const outcome = await db.transaction(async (tx) => {
      if (!(await reserveSlot(tx, addr.areaId, date, s.slot))) return "full" as const;
      const inserted = await tx
        .insert(pickups)
        .values({ userId: s.userId, addressId: s.addressId, areaId: addr.areaId, scheduleId: s.id, date, slot: s.slot, categories: s.categories })
        .onConflictDoNothing()
        .returning({ id: pickups.id });
      return inserted.length ? ("created" as const) : ("exists" as const);
    });
    if (outcome === "created") result.created.push(date);
    if (outcome === "full") result.skippedFull.push(date);
  }
  if (from <= horizon) await db.update(pickupSchedules).set({ materialisedThrough: horizon }).where(eq(pickupSchedules.id, s.id));
  return result;
}

/** Background job: extend every active schedule and send day-before reminders. Runs on start and every few hours. */
export async function runSchedulingJob(db: Db, timezone: string, now = new Date()) {
  const rules = await slotRules(db, timezone);
  const active = await db.select({ id: pickupSchedules.id, userId: pickupSchedules.userId }).from(pickupSchedules).where(eq(pickupSchedules.active, true));
  let created = 0;
  for (const s of active) {
    const r = await materialiseSchedule(db, s.id, rules, now);
    created += r.created.length;
    if (r.skippedFull.length) await notifyFull(db, s.userId, r.skippedFull);
  }
  const reminders = await sendReminders(db, rules, now);
  return { schedules: active.length, created, reminders };
}

export async function notifyFull(db: Db | Tx, userId: string, dates: string[]) {
  await db.insert(notifications).values({
    userId,
    type: "pickup_slot_full",
    title: "A recurring pickup couldn't be booked",
    body: `The slot was full on ${dates.join(", ")}. Please book another time for ${dates.length === 1 ? "that day" : "those days"}.`,
    link: "/schedule",
  });
}

/** One reminder per pickup happening tomorrow (local time); reminder_sent_at makes it run-once. */
export async function sendReminders(db: Db, rules: SlotRules, now = new Date()) {
  const tomorrow = addDays(todayIn(rules.timezone, now), 1);
  return db.transaction(async (tx) => {
    const due = await tx
      .update(pickups)
      .set({ reminderSentAt: now })
      .where(and(eq(pickups.date, tomorrow), isNull(pickups.reminderSentAt), inArray(pickups.status, ["scheduled", "assigned"])))
      .returning({ userId: pickups.userId, slot: pickups.slot });
    if (due.length)
      await tx.insert(notifications).values(
        due.map((p) => ({
          userId: p.userId,
          type: "pickup_reminder",
          title: "Pickup tomorrow",
          body: `Your pickup is tomorrow, ${SLOT_LABEL[p.slot].toLowerCase()}. Keep wet and dry waste in separate bags.`,
          link: "/schedule",
        })),
      );
    return due.length;
  });
}
