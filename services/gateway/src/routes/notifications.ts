import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../app.js";
import { notifications } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";

/** In-app notifications (pickup reminders, badges, level-ups, report reviews). */
export function notificationsRouter(ctx: AppContext) {
  const { db } = ctx;
  const router = Router();
  router.use(requireAuth(ctx));

  /** Your notifications, newest first, with the unread count. */
  router.get("/", async (req, res) => {
    const userId = req.user!.id;
    const [rows, [{ unread }]] = await Promise.all([
      db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(30),
      db.select({ unread: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, userId), isNull(notifications.readAt))),
    ]);
    res.json({ notifications: rows.map(({ userId: _u, ...n }) => n), unread });
  });

  /** Mark all your notifications read. */
  router.post("/read-all", async (req, res) => {
    await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, req.user!.id), isNull(notifications.readAt)));
    res.json({ unread: 0 });
  });

  /** Mark one notification read. */
  router.post("/:id/read", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, id), eq(notifications.userId, req.user!.id), isNull(notifications.readAt)));
    res.json({ ok: true });
  });

  return router;
}
