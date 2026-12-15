import { and, asc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { Router } from "express";
import crypto from "node:crypto";
import QRCode from "qrcode";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { areas, hubMaterials, hubs, hubVisits } from "../db/schema.js";
import { todayIn } from "../lib/dates.js";
import { isOpen, todaysHours, type Hours } from "../lib/hours.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CATEGORIES, type Category } from "../services/classifier.js";
import { directionsUrl } from "../services/hubs.js";
import { awardPoints } from "../services/rewards.js";

/** Geo check-ins must be within this distance of the hub. */
export const CHECKIN_RADIUS_M = 100;

const listQuery = z.object({
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  category: z.enum(CATEGORIES).optional(),
  q: z.string().trim().max(100).optional(),
  openNow: z.enum(["true", "false"]).optional(),
});
const checkInBody = z.union([
  z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(10_000).optional() }),
  z.object({ code: z.string().min(8).max(128) }),
]);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const hubBody = z.object({
  name: z.string().trim().min(3).max(100),
  address: z.string().trim().min(5).max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  phone: z.string().trim().max(30).nullable().optional(),
  areaId: z.string().uuid().nullable().optional(),
  materials: z.array(z.enum(CATEGORIES)).min(1, "Pick at least one material").max(6),
  hours: z
    .array(z.object({ day: z.number().int().min(0).max(6), open: hhmm, close: hhmm }))
    .max(7)
    .refine((h) => h.every((x) => x.open < x.close), "Closing time must be after opening time")
    .refine((h) => new Set(h.map((x) => x.day)).size === h.length, "One entry per weekday"),
  active: z.boolean().default(true),
});

/** Great-circle distance in metres. */
export function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = 6_371_000;
  const p1 = (a.lat * Math.PI) / 180;
  const p2 = (b.lat * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export function hubsRouter(ctx: AppContext) {
  const { db, config } = ctx;
  const router = Router();
  const auth = requireAuth(ctx);
  const tz = config.APP_TIMEZONE;
  const qrUrl = (id: string, secret: string) => `${config.PUBLIC_WEB_URL.replace(/\/$/, "")}/hubs/check-in?hub=${id}&code=${secret}`;

  async function materialsOf(ids: string[]) {
    if (!ids.length) return new Map<string, Category[]>();
    const rows = await db.select().from(hubMaterials).where(inArray(hubMaterials.hubId, ids));
    const map = new Map<string, Category[]>();
    for (const r of rows) map.set(r.hubId, [...(map.get(r.hubId) ?? []), r.category].sort());
    return map;
  }

  /** Public view of a hub. The QR secret is never included. */
  const view = (h: typeof hubs.$inferSelect, materials: Category[], from?: { lat: number; lng: number }) => ({
    id: h.id,
    name: h.name,
    address: h.address,
    lat: h.lat,
    lng: h.lng,
    phone: h.phone,
    hours: h.hours,
    materials,
    openNow: isOpen(h.hours, tz),
    todaysHours: todaysHours(h.hours, tz),
    distanceKm: from ? Math.round(distanceM(from, h) / 100) / 10 : null,
    directionsUrl: directionsUrl(h.lat, h.lng),
    isSeed: h.isSeed,
  });

  /** GET /api/hubs: active hubs, filtered by material, search text and open-now, nearest first when a location is given. */
  router.get("/", async (req, res) => {
    const q = listQuery.parse(req.query);
    const filters: SQL[] = [eq(hubs.active, true)];
    if (q.q) filters.push(or(ilike(hubs.name, `%${q.q}%`), ilike(hubs.address, `%${q.q}%`))!);
    if (q.category) filters.push(sql`exists (select 1 from ${hubMaterials} m where m.hub_id = "hubs"."id" and m.category = ${q.category})`);
    const rows = await db.select().from(hubs).where(and(...filters)).orderBy(asc(hubs.name));
    const mats = await materialsOf(rows.map((r) => r.id));
    const from = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : undefined;
    let list = rows.map((h) => view(h, mats.get(h.id) ?? [], from));
    if (q.openNow === "true") list = list.filter((h) => h.openNow);
    if (from) list.sort((a, b) => a.distanceKm! - b.distanceKm!);
    res.json({ hubs: list, checkInRadiusM: CHECKIN_RADIUS_M });
  });

  /** Hubs the signed-in user already checked in at today. */
  router.get("/visits/today", auth, async (req, res) => {
    const rows = await db
      .select({ hubId: hubVisits.hubId })
      .from(hubVisits)
      .where(and(eq(hubVisits.userId, req.user!.id), eq(hubVisits.visitDate, todayIn(tz))));
    res.json({ hubIds: rows.map((r) => r.hubId) });
  });

  /**
   * POST /api/hubs/:id/check-in with either the phone's location (must be within 100 m, and precise enough)
   * or the code from the hub's QR poster. One check-in per hub per day; the hub must be open.
   * Points follow the hub_visit rule (15 points, max 3 per day by default).
   */
  router.post("/:id/check-in", auth, requireRole("household"), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = checkInBody.parse(req.body);
    const [hub] = await db.select().from(hubs).where(and(eq(hubs.id, id), eq(hubs.active, true)));
    if (!hub) throw new HttpError(404, "Hub not found");
    if (!isOpen(hub.hours, tz)) throw new HttpError(409, "This hub is closed right now. Check in during opening hours.", "hub_closed");

    let method: "geo" | "qr";
    let dist: number | null = null;
    if ("code" in b) {
      if (!safeEqual(b.code, hub.qrSecret)) throw new HttpError(400, "That QR code isn't valid for this hub", "bad_code");
      method = "qr";
    } else {
      if ((b.accuracyM ?? 0) > CHECKIN_RADIUS_M) {
        throw new HttpError(400, "Your location isn't precise enough. Move outdoors or scan the hub's QR code.", "imprecise_location");
      }
      dist = Math.round(distanceM(b, hub));
      if (dist > CHECKIN_RADIUS_M) {
        throw new HttpError(400, `You're ${dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`} away. Check in within ${CHECKIN_RADIUS_M} m of the hub, or scan its QR code.`, "too_far");
      }
      method = "geo";
    }

    const result = await db.transaction(async (tx) => {
      const [visit] = await tx
        .insert(hubVisits)
        .values({ userId: req.user!.id, hubId: hub.id, visitDate: todayIn(tz), method, distanceM: dist })
        .onConflictDoNothing()
        .returning();
      if (!visit) throw new HttpError(409, "You've already checked in at this hub today", "already_checked_in");
      const award = await awardPoints(tx, { userId: req.user!.id, trigger: "hub_visit", sourceType: "hub_visit", sourceId: visit.id, timezone: tz });
      return { visit, award };
    });
    res.status(201).json({
      visit: { id: result.visit.id, method, distanceM: dist, hub: { id: hub.id, name: hub.name } },
      points: { awarded: result.award.awarded, balance: result.award.balance, reason: result.award.reason ?? null, levelUp: result.award.levelUp ?? null },
    });
  });

  /* ---------------------------------------------------------------- admin */
  const admin = [auth, requireRole("admin")];

  /** Admin: all hubs, including inactive ones, with check-ins in the last 30 days. */
  router.get("/admin/all", ...admin, async (_req, res) => {
    const rows = await db
      .select({
        hub: hubs,
        area: { id: areas.id, name: areas.name },
        visits30d: sql<number>`(select count(*)::int from ${hubVisits} v where v.hub_id = "hubs"."id" and v.visit_date >= current_date - 30)`,
      })
      .from(hubs)
      .leftJoin(areas, eq(areas.id, hubs.areaId))
      .orderBy(asc(hubs.name));
    const mats = await materialsOf(rows.map((r) => r.hub.id));
    res.json({
      hubs: rows.map((r) => ({
        ...view(r.hub, mats.get(r.hub.id) ?? []),
        active: r.hub.active,
        area: r.area?.id ? r.area : null,
        visits30d: r.visits30d,
      })),
    });
  });

  async function saveMaterials(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], hubId: string, materials: Category[]) {
    await tx.delete(hubMaterials).where(eq(hubMaterials.hubId, hubId));
    await tx.insert(hubMaterials).values([...new Set(materials)].map((category) => ({ hubId, category })));
  }

  /** Admin: add a hub (materials, weekly hours, map pin). */
  router.post("/", ...admin, async (req, res) => {
    const { materials, ...b } = hubBody.parse(req.body);
    const id = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(hubs)
        .values({ ...b, hours: b.hours as Hours, qrSecret: crypto.randomBytes(16).toString("hex") })
        .returning({ id: hubs.id });
      await saveMaterials(tx, row.id, materials);
      return row.id;
    });
    const [h] = await db.select().from(hubs).where(eq(hubs.id, id));
    res.status(201).json({ hub: view(h, materials) });
  });

  /** Admin: edit a hub. */
  router.patch("/:id", ...admin, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { materials, ...b } = hubBody.partial().refine((x) => Object.keys(x).length > 0, "Nothing to update").parse(req.body);
    await db.transaction(async (tx) => {
      const [row] = await tx.update(hubs).set(b).where(eq(hubs.id, id)).returning({ id: hubs.id });
      if (!row) throw new HttpError(404, "Hub not found");
      if (materials) await saveMaterials(tx, id, materials);
    });
    const [h] = await db.select().from(hubs).where(eq(hubs.id, id));
    res.json({ hub: { ...view(h, (await materialsOf([id])).get(id) ?? []), active: h.active } });
  });

  /** The hub's QR poster: an SVG linking to the web app's check-in page. */
  router.get("/:id/qr", ...admin, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [h] = await db.select({ id: hubs.id, name: hubs.name, qrSecret: hubs.qrSecret }).from(hubs).where(eq(hubs.id, id));
    if (!h) throw new HttpError(404, "Hub not found");
    const url = qrUrl(h.id, h.qrSecret);
    res.json({ url, svg: await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" }) });
  });

  /** New QR secret, e.g. if a photo of the poster was shared online. Old posters stop working. */
  router.post("/:id/qr/rotate", ...admin, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [row] = await db.update(hubs).set({ qrSecret: crypto.randomBytes(16).toString("hex") }).where(eq(hubs.id, id)).returning({ id: hubs.id });
    if (!row) throw new HttpError(404, "Hub not found");
    res.json({ rotated: true });
  });

  return router;
}
