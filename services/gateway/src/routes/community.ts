import crypto from "node:crypto";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { areas, driveParticipants, drives, dumpingReports, users } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { normaliseImage } from "../lib/images.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { awardPoints, notify } from "../services/rewards.js";
import { nearestArea } from "./addresses.js";
import { publicName } from "./rewards.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5 } });
const MAX_PENDING_REPORTS = 5;

const reportBody = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  description: z.string().trim().min(10, "Describe what's there (at least 10 characters)").max(500),
});
const reviewBody = z.object({ decision: z.enum(["verified", "rejected"]) });
const driveBody = z.object({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(1000),
  startsAt: z.coerce.date(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

/** Illegal-dumping reports (with an admin review queue) and community clean-up drives. */
export function communityRouter(ctx: AppContext) {
  const { db, storage, config } = ctx;
  const tz = config.APP_TIMEZONE;
  const router = Router();
  const auth = requireAuth(ctx);
  const admin = [auth, requireRole("admin")];

  const reportView = async (r: typeof dumpingReports.$inferSelect & { area?: string | null; reporter?: string }) => ({
    id: r.id,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    area: r.area ?? null,
    status: r.status,
    photoUrl: r.photoUrl ? await storage.signedUrl(r.photoUrl) : null,
    createdAt: r.createdAt,
    reviewedAt: r.reviewedAt,
    reporter: r.reporter,
    isSeed: r.isSeed,
  });

  /* ---------------------------------------------------------------- dumping reports */

  /** Report illegal dumping: location, description, optional photo. Points come only after an admin verifies it. */
  router.post("/reports", auth, requireRole("household"), upload.single("photo"), async (req, res) => {
    const b = reportBody.parse(req.body);
    const userId = req.user!.id;
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(dumpingReports)
      .where(and(eq(dumpingReports.userId, userId), eq(dumpingReports.status, "pending")));
    if (n >= MAX_PENDING_REPORTS) throw new HttpError(429, `You have ${n} reports waiting for review. Please wait until they're checked.`, "too_many_pending");
    const id = crypto.randomUUID();
    let photoKey: string | null = null;
    if (req.file) {
      if (!/^image\/(jpeg|png|webp)$/.test(req.file.mimetype)) throw new HttpError(400, "Photos must be JPEG, PNG or WebP", "bad_type");
      const { image } = await normaliseImage(req.file.buffer); // also strips EXIF (location, device)
      photoKey = `reports/${userId}/${id}.jpg`;
      await storage.put(photoKey, image, "image/jpeg");
    }
    const area = await nearestArea(db, b.lat, b.lng);
    const [r] = await db.insert(dumpingReports).values({ id, userId, lat: b.lat, lng: b.lng, description: b.description, areaId: area.id, photoUrl: photoKey }).returning();
    res.status(201).json({ report: await reportView({ ...r, area: area.name }) });
  });

  /** Your dumping reports and their review status. */
  router.get("/reports/mine", auth, async (req, res) => {
    const rows = await db
      .select({ r: dumpingReports, area: areas.name })
      .from(dumpingReports)
      .leftJoin(areas, eq(areas.id, dumpingReports.areaId))
      .where(eq(dumpingReports.userId, req.user!.id))
      .orderBy(desc(dumpingReports.createdAt));
    res.json({ reports: await Promise.all(rows.map((x) => reportView({ ...x.r, area: x.area }))) });
  });

  /** Admin: dumping reports, filterable by status. */
  router.get("/reports", ...admin, async (req, res) => {
    const { status } = z.object({ status: z.enum(["pending", "verified", "rejected"]).default("pending") }).parse(req.query);
    const rows = await db
      .select({ r: dumpingReports, area: areas.name, reporter: users.name })
      .from(dumpingReports)
      .innerJoin(users, eq(users.id, dumpingReports.userId))
      .leftJoin(areas, eq(areas.id, dumpingReports.areaId))
      .where(eq(dumpingReports.status, status))
      .orderBy(status === "pending" ? asc(dumpingReports.createdAt) : desc(dumpingReports.reviewedAt))
      .limit(100);
    res.json({ reports: await Promise.all(rows.map((x) => reportView({ ...x.r, area: x.area, reporter: x.reporter }))) });
  });

  /** Review queue: verifying awards the reporter (dumping_report_verified); either decision notifies them. */
  router.post("/reports/:id/review", ...admin, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { decision } = reviewBody.parse(req.body);
    const out = await db.transaction(async (tx) => {
      const [r] = await tx
        .update(dumpingReports)
        .set({ status: decision, reviewedBy: req.user!.id, reviewedAt: new Date() })
        .where(and(eq(dumpingReports.id, id), eq(dumpingReports.status, "pending")))
        .returning();
      if (!r) throw new HttpError(409, "This report was already reviewed or doesn't exist", "already_reviewed");
      if (decision === "verified") {
        const a = await awardPoints(tx, { userId: r.userId, trigger: "dumping_report_verified", sourceType: "dumping_report", sourceId: r.id, timezone: tz });
        await notify(tx, r.userId, "report_verified", "Your dumping report was verified", a.awarded ? `+${a.awarded} points. Thank you for keeping Delhi clean.` : "Thank you for keeping Delhi clean.", "/community");
        return { status: r.status, pointsAwarded: a.awarded };
      }
      await notify(tx, r.userId, "report_rejected", "Your dumping report couldn't be verified", "We couldn't confirm it from the details given.", "/community");
      return { status: r.status, pointsAwarded: 0 };
    });
    res.json(out);
  });

  /* ---------------------------------------------------------------- clean-up drives */

  /** Upcoming and past clean-up drives, with whether you joined. */
  router.get("/drives", auth, async (req, res) => {
    const rows = await db
      .select({
        d: drives,
        area: areas.name,
        participants: sql<number>`(select count(*)::int from ${driveParticipants} p where p.drive_id = "drives"."id")`,
        joined: sql<boolean>`exists (select 1 from ${driveParticipants} p where p.drive_id = "drives"."id" and p.user_id = ${req.user!.id})`,
        attended: sql<boolean>`exists (select 1 from ${driveParticipants} p where p.drive_id = "drives"."id" and p.user_id = ${req.user!.id} and p.attended)`,
      })
      .from(drives)
      .leftJoin(areas, eq(areas.id, drives.areaId))
      .where(gte(drives.startsAt, sql`now() - interval '60 days'`))
      .orderBy(asc(drives.startsAt));
    const now = Date.now();
    res.json({
      drives: rows.map((r) => ({
        id: r.d.id,
        title: r.d.title,
        description: r.d.description,
        startsAt: r.d.startsAt,
        lat: r.d.lat,
        lng: r.d.lng,
        area: r.area,
        participants: r.participants,
        joined: r.joined,
        attended: r.attended,
        upcoming: r.d.startsAt.getTime() > now,
        isSeed: r.d.isSeed,
      })),
    });
  });

  /** Sign up for a drive. */
  router.post("/drives/:id/join", auth, requireRole("household"), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [d] = await db.select().from(drives).where(eq(drives.id, id));
    if (!d) throw new HttpError(404, "Drive not found");
    if (d.startsAt.getTime() <= Date.now()) throw new HttpError(409, "This drive has already started", "drive_started");
    await db.insert(driveParticipants).values({ driveId: id, userId: req.user!.id }).onConflictDoNothing();
    res.status(201).json({ joined: true });
  });

  /** Leave a drive. */
  router.delete("/drives/:id/join", auth, requireRole("household"), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const [d] = await db.select().from(drives).where(eq(drives.id, id));
    if (!d) throw new HttpError(404, "Drive not found");
    if (d.startsAt.getTime() <= Date.now()) throw new HttpError(409, "This drive has already started", "drive_started");
    await db.delete(driveParticipants).where(and(eq(driveParticipants.driveId, id), eq(driveParticipants.userId, req.user!.id)));
    res.json({ joined: false });
  });

  /** Admin: plan a drive. */
  router.post("/drives", ...admin, async (req, res) => {
    const b = driveBody.parse(req.body);
    if (b.startsAt.getTime() < Date.now()) throw new HttpError(400, "The drive must start in the future", "past_start");
    const area = await nearestArea(db, b.lat, b.lng);
    const [d] = await db.insert(drives).values({ ...b, areaId: area.id }).returning();
    res.status(201).json({ drive: d });
  });

  /** Admin: who signed up for a drive. */
  router.get("/drives/:id/participants", ...admin, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const rows = await db
      .select({ userId: users.id, name: users.name, attended: driveParticipants.attended, joinedAt: driveParticipants.joinedAt })
      .from(driveParticipants)
      .innerJoin(users, eq(users.id, driveParticipants.userId))
      .where(eq(driveParticipants.driveId, id))
      .orderBy(asc(users.name));
    res.json({ participants: rows.map((r) => ({ ...r, displayName: publicName(r.name) })) });
  });

  /** After the drive: mark who came. Each attendee gets the drive_joined reward once. */
  router.post("/drives/:id/attendance", ...admin, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { userIds } = z.object({ userIds: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body);
    const [d] = await db.select().from(drives).where(eq(drives.id, id));
    if (!d) throw new HttpError(404, "Drive not found");
    if (d.startsAt.getTime() > Date.now()) throw new HttpError(409, "Attendance can be recorded once the drive has started", "not_started");
    const awarded = await db.transaction(async (tx) => {
      const marked = await tx
        .update(driveParticipants)
        .set({ attended: true })
        .where(and(eq(driveParticipants.driveId, id), inArray(driveParticipants.userId, userIds)))
        .returning({ userId: driveParticipants.userId });
      let total = 0;
      for (const m of marked) total += (await awardPoints(tx, { userId: m.userId, trigger: "drive_joined", sourceType: "drive", sourceId: id, timezone: tz })).awarded;
      return { marked: marked.length, pointsAwarded: total };
    });
    res.json(awarded);
  });

  return router;
}
