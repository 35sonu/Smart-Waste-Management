import { and, asc, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { addresses, areas, pickups, pickupSchedules, users } from "../db/schema.js";
import { addDays, todayIn } from "../lib/dates.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CATEGORIES } from "../services/classifier.js";
import {
  assertNoDuplicate,
  BOOKING_WINDOW_DAYS,
  bookedCounts,
  materialiseSchedule,
  notifyFull,
  reserveSlot,
  SLOT_LABEL,
  slotIsOpen,
  slotRules,
  SLOTS,
  type Slot,
} from "../services/scheduling.js";

const isoDate = z.string().date();
const categories = z.array(z.enum(CATEGORIES)).min(1, "Pick at least one kind of waste").max(6).transform((c) => [...new Set(c)]);
const bookBody = z.object({
  addressId: z.string().uuid(),
  date: isoDate,
  slot: z.enum(SLOTS),
  categories,
  estWeightKg: z.number().min(0.5).max(200).default(5),
  notes: z.string().trim().max(300).optional(),
});
const rescheduleBody = z.object({ date: isoDate, slot: z.enum(SLOTS) });
const scheduleBody = z
  .object({
    addressId: z.string().uuid(),
    slot: z.enum(SLOTS),
    frequency: z.enum(["weekly", "biweekly", "monthly"]),
    startDate: isoDate,
    endDate: isoDate.optional(),
    categories,
  })
  .refine((b) => !b.endDate || b.endDate >= b.startDate, { message: "End date must be after the start date", path: ["endDate"] });
const listQuery = z.object({
  when: z.enum(["upcoming", "past"]).default("upcoming"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
const dayQuery = z.object({ date: isoDate, areaId: z.string().uuid().optional() });

const ACTIVE = ["scheduled", "assigned", "en_route"] as const;

export function pickupsRouter(ctx: AppContext) {
  const { db, config } = ctx;
  const router = Router();
  router.use(requireAuth(ctx));
  const tz = config.APP_TIMEZONE;

  const ownAddress = async (req: Request, addressId: string) => {
    const [a] = await db
      .select({ id: addresses.id, areaId: addresses.areaId })
      .from(addresses)
      .where(and(eq(addresses.id, addressId), eq(addresses.userId, req.user!.id)));
    if (!a) throw new HttpError(404, "Address not found", "bad_address");
    return a;
  };
  const assertBookable = (date: string, slot: Slot, rules: Awaited<ReturnType<typeof slotRules>>) => {
    const today = todayIn(tz);
    if (date > addDays(today, BOOKING_WINDOW_DAYS)) throw new HttpError(400, `Pickups can be booked up to ${BOOKING_WINDOW_DAYS} days ahead`, "too_far");
    if (!slotIsOpen(date, slot, rules)) throw new HttpError(400, `That slot has closed. Bookings close ${rules.cutoffHours} hours before the slot starts.`, "slot_closed");
  };

  const pickupView = {
    id: pickups.id,
    date: pickups.date,
    slot: pickups.slot,
    status: pickups.status,
    categories: pickups.categories,
    estWeightKg: pickups.estWeightKg,
    actualWeightKg: pickups.actualWeightKg,
    notes: pickups.notes,
    scheduleId: pickups.scheduleId,
    sortingVerified: pickups.sortingVerified,
    completedAt: pickups.completedAt,
    isSeed: pickups.isSeed,
    address: { id: addresses.id, label: addresses.label, line1: addresses.line1 },
    area: { id: areas.id, name: areas.name },
  };
  const getPickup = async (id: string) => {
    const [p] = await db
      .select(pickupView)
      .from(pickups)
      .innerJoin(addresses, eq(addresses.id, pickups.addressId))
      .innerJoin(areas, eq(areas.id, pickups.areaId))
      .where(eq(pickups.id, id));
    return p;
  };
  /** Adds whether the household can still cancel or move it. */
  const withActions = (p: Awaited<ReturnType<typeof getPickup>>, rules: Awaited<ReturnType<typeof slotRules>>) => {
    const changeable = p.status === "scheduled" && slotIsOpen(p.date, p.slot, rules);
    return { ...p, canCancel: changeable, canReschedule: changeable };
  };

  /** Open places per date and slot for an address's area, from today through the booking window. */
  router.get("/slots", async (req, res) => {
    const { addressId } = z.object({ addressId: z.string().uuid() }).parse(req.query);
    const addr = await ownAddress(req, addressId);
    const rules = await slotRules(db, tz);
    const today = todayIn(tz);
    const last = addDays(today, BOOKING_WINDOW_DAYS);
    const [[area], counts, mine] = await Promise.all([
      db.select({ capacity: areas.slotCapacity, name: areas.name }).from(areas).where(eq(areas.id, addr.areaId)),
      bookedCounts(db, addr.areaId, today, last),
      db
        .select({ date: pickups.date, slot: pickups.slot })
        .from(pickups)
        .where(and(eq(pickups.addressId, addressId), gte(pickups.date, today), inArray(pickups.status, ACTIVE))),
    ]);
    const booked = new Set(mine.map((m) => `${m.date}|${m.slot}`));
    const days = [];
    for (let d = today; d <= last; d = addDays(d, 1)) {
      days.push({
        date: d,
        slots: SLOTS.map((slot) => {
          const taken = counts.get(`${d}|${slot}`) ?? 0;
          const open = slotIsOpen(d, slot, rules);
          return { slot, label: SLOT_LABEL[slot], remaining: Math.max(0, area.capacity - taken), open, bookedByYou: booked.has(`${d}|${slot}`) };
        }),
      });
    }
    res.json({ area: area.name, capacity: area.capacity, cutoffHours: rules.cutoffHours, days });
  });

  /** Book a one-off pickup. */
  router.post("/", async (req, res) => {
    const b = bookBody.parse(req.body);
    const addr = await ownAddress(req, b.addressId);
    const rules = await slotRules(db, tz);
    assertBookable(b.date, b.slot, rules);
    const id = await db.transaction(async (tx) => {
      await assertNoDuplicate(tx, addr.id, b.date, b.slot);
      if (!(await reserveSlot(tx, addr.areaId, b.date, b.slot))) throw new HttpError(409, "That slot is full. Please pick another time.", "slot_full");
      const [row] = await tx
        .insert(pickups)
        .values({ userId: req.user!.id, addressId: addr.id, areaId: addr.areaId, date: b.date, slot: b.slot, categories: b.categories, estWeightKg: b.estWeightKg, notes: b.notes })
        .returning({ id: pickups.id });
      return row.id;
    });
    res.status(201).json({ pickup: withActions(await getPickup(id), rules) });
  });

  /** The household's pickups: upcoming (soonest first) or past (latest first). */
  router.get("/", async (req, res) => {
    const q = listQuery.parse(req.query);
    const today = todayIn(tz);
    const filters: SQL[] = [eq(pickups.userId, req.user!.id)];
    filters.push(q.when === "upcoming" ? and(gte(pickups.date, today), inArray(pickups.status, ACTIVE))! : sql`(${pickups.date} < ${today} or ${pickups.status} not in ('scheduled','assigned','en_route'))`);
    const where = and(...filters);
    const order = q.when === "upcoming" ? [asc(pickups.date), sql`array_position(array['morning','afternoon','evening']::time_slot[], ${pickups.slot})`] : [desc(pickups.date)];
    const [rows, [{ total }]] = await Promise.all([
      db
        .select(pickupView)
        .from(pickups)
        .innerJoin(addresses, eq(addresses.id, pickups.addressId))
        .innerJoin(areas, eq(areas.id, pickups.areaId))
        .where(where)
        .orderBy(...order)
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db.select({ total: sql<number>`count(*)::int` }).from(pickups).where(where),
    ]);
    const rules = await slotRules(db, tz);
    res.json({ pickups: rows.map((p) => withActions(p, rules)), total, page: q.page, pageSize: q.pageSize });
  });

  const ownPickup = async (req: Request) => {
    const id = z.string().uuid().parse(req.params.id);
    const [p] = await db.select().from(pickups).where(and(eq(pickups.id, id), eq(pickups.userId, req.user!.id)));
    if (!p) throw new HttpError(404, "Pickup not found");
    return p;
  };

  /** Cancel your pickup (before the slot's cut-off). */
  router.post("/:id/cancel", async (req, res) => {
    const p = await ownPickup(req);
    const rules = await slotRules(db, tz);
    if (p.status !== "scheduled") throw new HttpError(409, "Only scheduled pickups can be cancelled", "not_cancellable");
    if (!slotIsOpen(p.date, p.slot, rules)) throw new HttpError(409, `Pickups can't be cancelled within ${rules.cutoffHours} hours of the slot`, "too_late");
    await db.update(pickups).set({ status: "cancelled" }).where(eq(pickups.id, p.id));
    res.json({ pickup: withActions(await getPickup(p.id), rules) });
  });

  /** Move your pickup to another open slot (before the cut-off). */
  router.post("/:id/reschedule", async (req, res) => {
    const p = await ownPickup(req);
    const b = rescheduleBody.parse(req.body);
    const rules = await slotRules(db, tz);
    if (p.status !== "scheduled") throw new HttpError(409, "Only scheduled pickups can be moved", "not_reschedulable");
    if (!slotIsOpen(p.date, p.slot, rules)) throw new HttpError(409, `Pickups can't be moved within ${rules.cutoffHours} hours of the slot`, "too_late");
    if (b.date === p.date && b.slot === p.slot) throw new HttpError(400, "That's the same slot", "same_slot");
    assertBookable(b.date, b.slot, rules);
    await db.transaction(async (tx) => {
      await assertNoDuplicate(tx, p.addressId, b.date, b.slot, p.id);
      if (!(await reserveSlot(tx, p.areaId, b.date, b.slot, p.id))) throw new HttpError(409, "That slot is full. Please pick another time.", "slot_full");
      // The schedule's materialised_through mark stops the job recreating the original date.
      await tx.update(pickups).set({ date: b.date, slot: b.slot, reminderSentAt: null }).where(eq(pickups.id, p.id));
    });
    res.json({ pickup: withActions(await getPickup(p.id), rules) });
  });

  /* ---- recurring schedules ---- */
  /** Your recurring pickups. */
  router.get("/schedules", async (req, res) => {
    const rows = await db
      .select({
        id: pickupSchedules.id,
        slot: pickupSchedules.slot,
        frequency: pickupSchedules.frequency,
        startDate: pickupSchedules.startDate,
        endDate: pickupSchedules.endDate,
        categories: pickupSchedules.categories,
        active: pickupSchedules.active,
        address: { id: addresses.id, label: addresses.label, line1: addresses.line1 },
        nextDate: sql<string | null>`(select min(p.date)::text from pickups p where p.schedule_id = ${pickupSchedules.id} and p.status = 'scheduled' and p.date >= ${todayIn(tz)})`,
      })
      .from(pickupSchedules)
      .innerJoin(addresses, eq(addresses.id, pickupSchedules.addressId))
      .where(and(eq(pickupSchedules.userId, req.user!.id), eq(pickupSchedules.active, true)))
      .orderBy(asc(pickupSchedules.createdAt));
    res.json({ schedules: rows });
  });

  /** Create a recurring pickup; occurrences for the next few weeks are booked right away. */
  router.post("/schedules", async (req, res) => {
    const b = scheduleBody.parse(req.body);
    await ownAddress(req, b.addressId);
    const today = todayIn(tz);
    if (b.startDate < today) throw new HttpError(400, "The start date can't be in the past", "past_start");
    if (b.startDate > addDays(today, BOOKING_WINDOW_DAYS)) throw new HttpError(400, `Start within the next ${BOOKING_WINDOW_DAYS} days`, "too_far");
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(pickupSchedules)
      .where(and(eq(pickupSchedules.userId, req.user!.id), eq(pickupSchedules.active, true)));
    if (n >= 3) throw new HttpError(400, "You can have up to 3 recurring pickups", "too_many_schedules");
    const [s] = await db
      .insert(pickupSchedules)
      .values({ userId: req.user!.id, addressId: b.addressId, slot: b.slot, frequency: b.frequency, startDate: b.startDate, endDate: b.endDate, categories: b.categories })
      .returning();
    const result = await materialiseSchedule(db, s.id, await slotRules(db, tz));
    if (result.skippedFull.length) await notifyFull(db, req.user!.id, result.skippedFull);
    res.status(201).json({ schedule: s, booked: result.created, skippedFull: result.skippedFull });
  });

  /** Stop a recurring pickup and cancel its upcoming occurrences that can still be cancelled. */
  router.delete("/schedules/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rules = await slotRules(db, tz);
    const cancelled = await db.transaction(async (tx) => {
      const [s] = await tx
        .update(pickupSchedules)
        .set({ active: false, endDate: todayIn(tz) })
        .where(and(eq(pickupSchedules.id, id), eq(pickupSchedules.userId, req.user!.id), eq(pickupSchedules.active, true)))
        .returning({ id: pickupSchedules.id });
      if (!s) throw new HttpError(404, "Recurring pickup not found");
      const upcoming = await tx
        .select({ id: pickups.id, date: pickups.date, slot: pickups.slot })
        .from(pickups)
        .where(and(eq(pickups.scheduleId, id), eq(pickups.status, "scheduled"), gte(pickups.date, todayIn(tz))));
      const ids = upcoming.filter((p) => slotIsOpen(p.date, p.slot, rules)).map((p) => p.id);
      if (ids.length) await tx.update(pickups).set({ status: "cancelled" }).where(inArray(pickups.id, ids));
      return ids.length;
    });
    res.json({ cancelledPickups: cancelled });
  });

  /* ---- staff: who is being collected on a day (route planning builds on this) ---- */
  /** Staff: a day's pickups with map coordinates. */
  router.get("/day", requireRole("admin", "collector"), async (req, res) => {
    const q = dayQuery.parse(req.query);
    const where = and(eq(pickups.date, q.date), inArray(pickups.status, [...ACTIVE, "completed", "missed"]), q.areaId ? eq(pickups.areaId, q.areaId) : undefined);
    const rows = await db
      .select({
        id: pickups.id,
        slot: pickups.slot,
        status: pickups.status,
        categories: pickups.categories,
        estWeightKg: pickups.estWeightKg,
        notes: pickups.notes,
        household: users.name,
        address: addresses.line1,
        lat: addresses.lat,
        lng: addresses.lng,
        area: areas.name,
      })
      .from(pickups)
      .innerJoin(users, eq(users.id, pickups.userId))
      .innerJoin(addresses, eq(addresses.id, pickups.addressId))
      .innerJoin(areas, eq(areas.id, pickups.areaId))
      .where(where)
      .orderBy(areas.name, sql`array_position(array['morning','afternoon','evening']::time_slot[], ${pickups.slot})`, addresses.line1);
    const totals = SLOTS.map((slot) => ({
      slot,
      pickups: rows.filter((r) => r.slot === slot).length,
      estWeightKg: Math.round(rows.filter((r) => r.slot === slot).reduce((a, r) => a + r.estWeightKg, 0) * 10) / 10,
    }));
    res.json({ date: q.date, pickups: rows, totals });
  });

  return router;
}
