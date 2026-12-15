import { asc, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { areas, vehicles } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CATEGORIES } from "../services/classifier.js";

const body = z.object({
  code: z.string().trim().min(2).max(30),
  capacityKg: z.number().int().min(100).max(20_000),
  allowedCategories: z.array(z.enum(CATEGORIES)).max(6).default([]),
  areaId: z.string().uuid().nullable(),
  depotLat: z.number().min(-90).max(90),
  depotLng: z.number().min(-180).max(180),
  active: z.boolean().default(true),
});

/** Admin: the truck fleet used by route planning. */
export function vehiclesRouter(ctx: AppContext) {
  const { db } = ctx;
  const router = Router();
  router.use(requireAuth(ctx), requireRole("admin"));

  /** Admin: trucks with capacity, area, accepted waste types and shift. */
  router.get("/", async (_req, res) => {
    const rows = await db
      .select({
        id: vehicles.id,
        code: vehicles.code,
        capacityKg: vehicles.capacityKg,
        allowedCategories: vehicles.allowedCategories,
        depotLat: vehicles.depotLat,
        depotLng: vehicles.depotLng,
        active: vehicles.active,
        area: { id: areas.id, name: areas.name },
      })
      .from(vehicles)
      .leftJoin(areas, eq(areas.id, vehicles.areaId))
      .orderBy(asc(vehicles.code));
    res.json({ vehicles: rows.map((v) => ({ ...v, area: v.area?.id ? v.area : null })) });
  });

  /** Admin: add a truck. */
  router.post("/", async (req, res) => {
    const b = body.parse(req.body);
    const [dup] = await db.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.code, b.code));
    if (dup) throw new HttpError(409, "A truck with this code already exists", "duplicate_code");
    const [row] = await db.insert(vehicles).values(b).returning();
    res.status(201).json({ vehicle: row });
  });

  /** Admin: edit or deactivate a truck. */
  router.patch("/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const b = body.partial().refine((x) => Object.keys(x).length > 0, "Nothing to update").parse(req.body);
    const [row] = await db.update(vehicles).set(b).where(eq(vehicles.id, id)).returning();
    if (!row) throw new HttpError(404, "Truck not found");
    res.json({ vehicle: row });
  });

  return router;
}
