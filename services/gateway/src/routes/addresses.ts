import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import type { Db } from "../db/client.js";
import { addresses, areas, pickups, pickupSchedules } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";

const MAX_ADDRESSES = 5;

const body = z.object({
  label: z.string().trim().min(1).max(40).default("Home"),
  line1: z.string().trim().min(5, "Enter the full address").max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  isDefault: z.boolean().optional(),
});

/** Assigns the area whose centre is closest (areas are the city's collection zones). */
export async function nearestArea(db: Db, lat: number, lng: number) {
  const [area] = await db
    .select({ id: areas.id, name: areas.name })
    .from(areas)
    .orderBy(sql`power(${areas.centerLat} - ${lat}, 2) + power((${areas.centerLng} - ${lng}) * cos(radians(${lat})), 2)`)
    .limit(1);
  if (!area) throw new HttpError(500, "No service areas are configured");
  return area;
}

/** The household's pickup addresses. Each is placed in the nearest service area automatically. */
export function addressesRouter(ctx: AppContext) {
  const { db } = ctx;
  const router = Router();
  router.use(requireAuth(ctx));

  const list = (userId: string) =>
    db
      .select({
        id: addresses.id,
        label: addresses.label,
        line1: addresses.line1,
        lat: addresses.lat,
        lng: addresses.lng,
        isDefault: addresses.isDefault,
        area: { id: areas.id, name: areas.name },
      })
      .from(addresses)
      .innerJoin(areas, eq(areas.id, addresses.areaId))
      .where(eq(addresses.userId, userId))
      .orderBy(desc(addresses.isDefault), asc(addresses.createdAt));

  /** Your saved addresses. */
  router.get("/", async (req, res) => {
    res.json({ addresses: await list(req.user!.id) });
  });

  /** Add an address with a map pin; the collection area is assigned from the pin. */
  router.post("/", async (req, res) => {
    const b = body.parse(req.body);
    const userId = req.user!.id;
    const area = await nearestArea(db, b.lat, b.lng);
    const id = await db.transaction(async (tx) => {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(addresses).where(eq(addresses.userId, userId));
      if (n >= MAX_ADDRESSES) throw new HttpError(400, `You can save up to ${MAX_ADDRESSES} addresses`, "too_many_addresses");
      const makeDefault = n === 0 || b.isDefault === true;
      if (makeDefault) await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
      const [row] = await tx
        .insert(addresses)
        .values({ userId, label: b.label, line1: b.line1, lat: b.lat, lng: b.lng, areaId: area.id, isDefault: makeDefault })
        .returning({ id: addresses.id });
      return row.id;
    });
    const all = await list(userId);
    res.status(201).json({ address: all.find((a) => a.id === id), addresses: all });
  });

  /** Edit an address; moving the pin re-assigns the area of its scheduled pickups. */
  router.patch("/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = body.partial().refine((x) => Object.keys(x).length > 0, "Nothing to update").parse(req.body);
    if ((b.lat === undefined) !== (b.lng === undefined)) throw new HttpError(400, "Send both lat and lng", "bad_location");
    const userId = req.user!.id;
    const area = b.lat !== undefined ? await nearestArea(db, b.lat, b.lng!) : null;
    await db.transaction(async (tx) => {
      if (b.isDefault) await tx.update(addresses).set({ isDefault: false }).where(eq(addresses.userId, userId));
      const [row] = await tx
        .update(addresses)
        .set({ ...b, isDefault: b.isDefault || undefined, ...(area ? { areaId: area.id } : {}) })
        .where(and(eq(addresses.id, id), eq(addresses.userId, userId)))
        .returning({ id: addresses.id });
      if (!row) throw new HttpError(404, "Address not found");
      // Upcoming pickups follow the address into its (possibly new) area.
      if (area) await tx.update(pickups).set({ areaId: area.id }).where(and(eq(pickups.addressId, id), eq(pickups.status, "scheduled")));
    });
    res.json({ addresses: await list(userId) });
  });

  /** Only unused addresses can be deleted; pickups keep a reference to where they happened. */
  router.delete("/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const userId = req.user!.id;
    const [used] = await db
      .select({ n: sql<number>`(select count(*) from ${pickups} where ${pickups.addressId} = ${id}) + (select count(*) from ${pickupSchedules} where ${pickupSchedules.addressId} = ${id})` })
      .from(sql`(select 1) as one`);
    if (Number(used.n) > 0) throw new HttpError(409, "This address has pickups, so it can't be deleted. You can edit it instead.", "address_in_use");
    const [row] = await db.delete(addresses).where(and(eq(addresses.id, id), eq(addresses.userId, userId))).returning({ isDefault: addresses.isDefault });
    if (!row) throw new HttpError(404, "Address not found");
    if (row.isDefault) {
      const [next] = await db.select({ id: addresses.id }).from(addresses).where(eq(addresses.userId, userId)).orderBy(asc(addresses.createdAt)).limit(1);
      if (next) await db.update(addresses).set({ isDefault: true }).where(eq(addresses.id, next.id));
    }
    res.json({ addresses: await list(userId) });
  });

  return router;
}
