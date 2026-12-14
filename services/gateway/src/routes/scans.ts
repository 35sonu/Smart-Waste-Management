import { and, count, desc, eq, gte, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import { Router, type Request } from "express";
import multer from "multer";
import crypto from "node:crypto";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { scans, users } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { normaliseImage } from "../lib/images.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CATEGORIES, type Category, type Group } from "../services/classifier.js";
import { nearestHubs } from "../services/hubs.js";
import { awardPoints } from "../services/rewards.js";
import { getSetting } from "../services/settings.js";

export const GROUP_OF: Record<Category, Group> = {
  plastic: "recyclable",
  paper: "recyclable",
  glass: "recyclable",
  metal: "recyclable",
  organic: "organic",
  other: "non_recyclable",
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } });

const coord = (min: number, max: number) => z.coerce.number().min(min).max(max);
const scanBody = z.object({ lat: coord(-90, 90).optional(), lng: coord(-180, 180).optional() });
const listQuery = z.object({
  category: z.enum(CATEGORIES).optional(),
  group: z.enum(["recyclable", "organic", "non_recyclable"]).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});
const feedbackBody = z.object({ category: z.enum(CATEGORIES) });

type ScanRow = typeof scans.$inferSelect;

export function scansRouter(ctx: AppContext) {
  const { config, db, storage, classifier } = ctx;
  const router = Router();
  const auth = requireAuth(ctx);

  const toDto = async (s: ScanRow, threshold: number) => ({
    id: s.id,
    category: s.category,
    group: s.group,
    confidence: s.confidence,
    scores: s.scores,
    modelVersion: s.modelVersion,
    correctedCategory: s.correctedCategory,
    /** What the household should act on: their correction if they made one, else the model's answer. */
    finalCategory: s.correctedCategory ?? s.category,
    needsConfirmation: s.correctedCategory === null && s.confidence < threshold,
    verified: s.verifiedAt !== null,
    pointsAwarded: s.pointsAwarded,
    imageUrl: s.imageUrl ? await storage.signedUrl(s.imageUrl) : null,
    thumbnailUrl: s.thumbnailUrl ? await storage.signedUrl(s.thumbnailUrl) : null,
    isSeed: s.isSeed,
    createdAt: s.createdAt,
  });
  const threshold = () => getSetting(db, "low_confidence_threshold", 0.6);

  /** Sorting guide (bin, tips, examples per category). Public: it's general advice. */
  router.get("/guide", async (_req, res) => {
    res.json({ guide: await getSetting(db, "sorting_guide", {}), lowConfidenceThreshold: await threshold() });
  });

  /** Which model is serving and how accurate it measured; shown on the page for honesty. */
  router.get("/model", async (_req, res) => {
    res.json(await classifier.modelInfo());
  });

  /**
   * POST /api/scans (multipart: image, optional lat/lng)
   * Normalise image -> classify -> store image -> save scan + award points (one transaction).
   */
  router.post("/", auth, upload.single("image"), async (req: Request, res) => {
    if (!req.file) throw new HttpError(400, "Choose a photo to scan", "no_image");
    const { lat, lng } = scanBody.parse(req.body ?? {});
    const user = req.user!;

    const { image, thumb } = await normaliseImage(req.file.buffer);
    const result = await classifier.classify(image);
    if (!CATEGORIES.includes(result.category)) throw new HttpError(502, "Unexpected classifier response");

    const id = crypto.randomUUID();
    const imageKey = `scans/${user.id}/${id}.jpg`;
    const thumbKey = `scans/${user.id}/${id}_thumb.jpg`;
    await Promise.all([storage.put(imageKey, image, "image/jpeg"), storage.put(thumbKey, thumb, "image/jpeg")]);

    const { scan, award } = await db.transaction(async (tx) => {
      const [scan] = await tx
        .insert(scans)
        .values({
          id,
          userId: user.id,
          imageUrl: imageKey,
          thumbnailUrl: thumbKey,
          category: result.category,
          group: GROUP_OF[result.category],
          confidence: result.confidence,
          scores: result.scores,
          modelVersion: result.model_version,
        })
        .returning();
      // Points are for households; staff can use the assistant without earning.
      if (user.role !== "household") return { scan, award: null };
      const award = await awardPoints(tx, { userId: user.id, trigger: "scan", sourceType: "scan", sourceId: id, timezone: config.APP_TIMEZONE });
      if (award.awarded) await tx.update(scans).set({ pointsAwarded: award.awarded }).where(eq(scans.id, id));
      return { scan: { ...scan, pointsAwarded: award.awarded }, award };
    });

    const nearest = lat !== undefined && lng !== undefined ? (await nearestHubs(db, { lat, lng, category: result.category }))[0] ?? null : null;
    res.status(201).json({
      scan: await toDto(scan, await threshold()),
      points: award ? { awarded: award.awarded, balance: award.balance, reason: award.reason ?? null, levelUp: award.levelUp ?? null } : null,
      coverage: result.coverage,
      latencyMs: result.latency_ms,
      nearestHub: nearest,
    });
  });

  /** The signed-in user's scan history with filters. */
  router.get("/", auth, async (req, res) => {
    const q = listQuery.parse(req.query);
    const filters: SQL[] = [eq(scans.userId, req.user!.id)];
    const category = sql`coalesce(${scans.correctedCategory}, ${scans.category})`;
    if (q.category) filters.push(sql`${category} = ${q.category}`);
    if (q.group) {
      const cats = CATEGORIES.filter((c) => GROUP_OF[c] === q.group);
      filters.push(sql`${category} in (${sql.join(cats.map((c) => sql`${c}`), sql`, `)})`);
    }
    if (q.from) filters.push(gte(scans.createdAt, new Date(`${q.from}T00:00:00Z`)));
    if (q.to) filters.push(lt(scans.createdAt, new Date(new Date(`${q.to}T00:00:00Z`).getTime() + 86_400_000)));
    const where = and(...filters);
    const [rows, [{ total }], [{ points }]] = await Promise.all([
      db.select().from(scans).where(where).orderBy(desc(scans.createdAt)).limit(q.pageSize).offset((q.page - 1) * q.pageSize),
      db.select({ total: count() }).from(scans).where(where),
      db.select({ points: sql<number>`coalesce(sum(${scans.pointsAwarded}), 0)::int` }).from(scans).where(where),
    ]);
    const t = await threshold();
    res.json({ scans: await Promise.all(rows.map((r) => toDto(r, t))), total, pointsInView: points, page: q.page, pageSize: q.pageSize });
  });

  /** Confirm or correct a result. Stored for retraining; doesn't change points. */
  router.post("/:id/feedback", auth, async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { category } = feedbackBody.parse(req.body);
    const [updated] = await db
      .update(scans)
      .set({ correctedCategory: category })
      .where(and(eq(scans.id, id), eq(scans.userId, req.user!.id)))
      .returning();
    if (!updated) throw new HttpError(404, "Scan not found");
    res.json({ scan: await toDto(updated, await threshold()) });
  });

  /** Admin: corrections as CSV, to build a retraining set (signed image links valid 7 days). */
  router.get("/corrections.csv", auth, requireRole("admin"), async (_req, res) => {
    const rows = await db
      .select({ s: scans, email: users.email })
      .from(scans)
      .innerJoin(users, eq(users.id, scans.userId))
      .where(isNotNull(scans.correctedCategory))
      .orderBy(desc(scans.createdAt));
    const esc = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
    const lines = [["scan_id", "created_at", "predicted", "corrected", "confidence", "model_version", "image_url"].join(",")];
    for (const { s } of rows) {
      const url = s.imageUrl ? await storage.signedUrl(s.imageUrl, 7 * 86_400) : "";
      lines.push([s.id, s.createdAt.toISOString(), s.category, s.correctedCategory, s.confidence, s.modelVersion, url].map(esc).join(","));
    }
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="scan-corrections.csv"');
    res.send(lines.join("\n"));
  });

  return router;
}
