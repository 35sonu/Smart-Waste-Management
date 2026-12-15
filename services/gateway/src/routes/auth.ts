import { and, eq, sql } from "drizzle-orm";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AppDeps } from "../app.js";
import { areas, levels, referrals, users } from "../db/schema.js";
import { hashPassword, newReferralCode, signToken, verifyPassword, type Role } from "../lib/auth.js";
import { HttpError } from "../lib/http.js";
import { requireAuth } from "../middleware/auth.js";

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "Password must contain a letter and a number");

const registerBody = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(200),
  password: passwordSchema,
  areaId: z.string().uuid().optional(),
  referralCode: z.string().trim().toUpperCase().length(8).optional().or(z.literal("").transform(() => undefined)),
});
const loginBody = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) });

/** The shape of a user returned to clients. Never includes the password hash or token version. */
export async function publicUser({ db }: Pick<AppDeps, "db">, userId: string) {
  const [row] = await db
    .select({
      id: users.id, name: users.name, email: users.email, role: users.role, referralCode: users.referralCode,
      streakDays: users.streakDays, createdAt: users.createdAt, isActive: users.isActive,
      area: { id: areas.id, name: areas.name }, level: { id: levels.id, name: levels.name },
    })
    .from(users)
    .leftJoin(areas, eq(areas.id, users.areaId))
    .leftJoin(levels, eq(levels.id, users.levelId))
    .where(eq(users.id, userId));
  if (!row) throw new HttpError(404, "User not found");
  return { ...row, area: row.area?.id ? row.area : null, level: row.level?.id ? row.level : null };
}

export function authRouter(deps: AppDeps) {
  const { config, db } = deps;
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: config.AUTH_RATE_LIMIT, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many attempts. Try again in a few minutes.", code: "rate_limited" },
  });
  const issue = (u: { id: string; role: Role; tokenVersion: number }) =>
    signToken({ sub: u.id, role: u.role, tv: u.tokenVersion }, config.JWT_SECRET, config.JWT_EXPIRES_IN);

  /** POST /api/auth/register: always creates a household account. Staff roles are granted by an admin. */
  router.post("/register", limiter, async (req, res) => {
    const body = registerBody.parse(req.body);
    const user = await db.transaction(async (tx) => {
      const [exists] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${body.email}`);
      if (exists) throw new HttpError(409, "An account with this email already exists", "email_taken");

      let referrerId: string | undefined;
      if (body.referralCode) {
        const [ref] = await tx.select({ id: users.id }).from(users).where(and(eq(users.referralCode, body.referralCode), eq(users.isActive, true)));
        if (!ref) throw new HttpError(400, "That referral code doesn't exist", "bad_referral");
        referrerId = ref.id;
      }
      if (body.areaId) {
        const [area] = await tx.select({ id: areas.id }).from(areas).where(eq(areas.id, body.areaId));
        if (!area) throw new HttpError(400, "Unknown area", "bad_area");
      }
      const [lowest] = await tx.select({ id: levels.id }).from(levels).orderBy(levels.minPoints).limit(1);
      const [created] = await tx
        .insert(users)
        .values({
          name: body.name, email: body.email, passwordHash: await hashPassword(body.password), role: "household",
          areaId: body.areaId, referralCode: newReferralCode(), referredBy: referrerId, levelId: lowest?.id,
        })
        .returning({ id: users.id, role: users.role, tokenVersion: users.tokenVersion });
      // The referrer is rewarded later, when this user completes their first pickup (Phase 8).
      if (referrerId) await tx.insert(referrals).values({ referrerId, refereeId: created.id });
      return created;
    });
    res.status(201).json({ token: issue(user), user: await publicUser(deps, user.id) });
  });

  /** Sign in with email and password; returns a JWT and the user. */
  router.post("/login", limiter, async (req, res) => {
    const { email, password } = loginBody.parse(req.body);
    const [user] = await db
      .select({ id: users.id, role: users.role, passwordHash: users.passwordHash, isActive: users.isActive, tokenVersion: users.tokenVersion })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`);
    const ok = await verifyPassword(password, user?.passwordHash);
    if (!user || !ok) throw new HttpError(401, "Wrong email or password", "bad_credentials");
    if (!user.isActive) throw new HttpError(403, "This account has been deactivated", "account_disabled");
    res.json({ token: issue(user), user: await publicUser(deps, user.id) });
  });

  /** The signed-in user, with points balance and level. */
  router.get("/me", requireAuth(deps), async (req, res) => {
    res.json({ user: await publicUser(deps, req.user!.id) });
  });

  return router;
}
