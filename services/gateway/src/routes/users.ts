import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { areas, users } from "../db/schema.js";
import { hashPassword, ROLES, signToken, verifyPassword } from "../lib/auth.js";
import { HttpError } from "../lib/http.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { passwordSchema, publicUser } from "./auth.js";

const profileBody = z
  .object({ name: z.string().trim().min(2).max(80).optional(), areaId: z.string().uuid().nullable().optional() })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");
const passwordBody = z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema });
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const adminPatch = z
  .object({ role: z.enum(ROLES).optional(), isActive: z.boolean().optional(), areaId: z.string().uuid().nullable().optional() })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");

export function usersRouter(deps: AppDeps) {
  const { config, db } = deps;
  const router = Router();
  const auth = requireAuth(deps);

  /* ---- the signed-in user's own profile ---- */
  /** Update your own name, area or notification settings. */
  router.patch("/me", auth, async (req, res) => {
    const body = profileBody.parse(req.body);
    if (body.areaId) {
      const [area] = await db.select({ id: areas.id }).from(areas).where(eq(areas.id, body.areaId));
      if (!area) throw new HttpError(400, "Unknown area", "bad_area");
    }
    await db.update(users).set(body).where(eq(users.id, req.user!.id));
    res.json({ user: await publicUser(deps, req.user!.id) });
  });

  /** Changing the password revokes every other session (token_version bump) and returns a fresh token. */
  router.post("/me/password", auth, async (req, res) => {
    const { currentPassword, newPassword } = passwordBody.parse(req.body);
    const [row] = await db.select({ hash: users.passwordHash }).from(users).where(eq(users.id, req.user!.id));
    if (!(await verifyPassword(currentPassword, row?.hash))) throw new HttpError(400, "Current password is wrong", "bad_password");
    const [updated] = await db
      .update(users)
      .set({ passwordHash: await hashPassword(newPassword), tokenVersion: sql`${users.tokenVersion} + 1` })
      .where(eq(users.id, req.user!.id))
      .returning({ id: users.id, role: users.role, tokenVersion: users.tokenVersion });
    res.json({ token: signToken({ sub: updated.id, role: updated.role, tv: updated.tokenVersion }, config.JWT_SECRET, config.JWT_EXPIRES_IN) });
  });

  /* ---- admin: user management ---- */
  /** Admin: list and search users by role, area or text. */
  router.get("/", auth, requireRole("admin"), async (req, res) => {
    const q = listQuery.parse(req.query);
    const filters: SQL[] = [];
    if (q.role) filters.push(eq(users.role, q.role));
    if (q.search) filters.push(or(ilike(users.name, `%${q.search}%`), ilike(users.email, `%${q.search}%`))!);
    const where = filters.length ? and(...filters) : undefined;
    const [rows, [{ total }]] = await Promise.all([
      db
        .select({ id: users.id, name: users.name, email: users.email, role: users.role, isActive: users.isActive, isSeed: users.isSeed, createdAt: users.createdAt, area: areas.name })
        .from(users)
        .leftJoin(areas, eq(areas.id, users.areaId))
        .where(where)
        .orderBy(desc(users.createdAt), users.email)
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      db.select({ total: sql<number>`count(*)::int` }).from(users).where(where),
    ]);
    res.json({ users: rows, total, page: q.page, pageSize: q.pageSize });
  });

  /** Role, area and activation changes. Deactivating or changing the role revokes the user's sessions. */
  router.patch("/:id", auth, requireRole("admin"), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const body = adminPatch.parse(req.body);
    if (id === req.user!.id && (body.role !== undefined || body.isActive === false)) {
      throw new HttpError(400, "You can't change your own role or deactivate yourself", "self_change");
    }
    const revoke = body.role !== undefined || body.isActive === false;
    const [updated] = await db
      .update(users)
      .set({ ...body, ...(revoke ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}) })
      .where(eq(users.id, id))
      .returning({ id: users.id });
    if (!updated) throw new HttpError(404, "User not found");
    res.json({ user: await publicUser(deps, id) });
  });

  return router;
}
