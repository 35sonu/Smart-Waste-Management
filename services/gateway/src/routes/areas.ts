import { Router } from "express";
import type { AppDeps } from "../app.js";
import { areas } from "../db/schema.js";

/** GET /api/areas: public list used by the registration and profile forms. */
export function areasRouter({ db }: AppDeps) {
  const router = Router();
  /** The city's collection areas (public; used on sign-up). */
  router.get("/", async (_req, res) => {
    const rows = await db.select({ id: areas.id, name: areas.name, city: areas.city }).from(areas).orderBy(areas.name);
    res.json({ areas: rows });
  });
  return router;
}
