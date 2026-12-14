import { eq } from "drizzle-orm";
import type { NextFunction, Request, Response } from "express";
import type { AppDeps } from "../app.js";
import { users } from "../db/schema.js";
import { verifyToken, type Role } from "../lib/auth.js";
import { HttpError } from "../lib/http.js";

export interface AuthUser {
  id: string;
  role: Role;
  name: string;
  email: string;
  areaId: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * Verifies the Bearer token, then re-reads the user so that role changes, deactivation and
 * password changes (token_version bump) take effect immediately instead of when the token expires.
 */
export function requireAuth({ config, db }: Pick<AppDeps, "config" | "db">) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) throw new HttpError(401, "Please sign in", "auth_required");

    let claims;
    try {
      claims = verifyToken(token, config.JWT_SECRET);
    } catch {
      throw new HttpError(401, "Your session has expired. Please sign in again.", "invalid_token");
    }
    const [user] = await db
      .select({ id: users.id, role: users.role, name: users.name, email: users.email, areaId: users.areaId, isActive: users.isActive, tokenVersion: users.tokenVersion })
      .from(users)
      .where(eq(users.id, claims.sub));
    if (!user || !user.isActive || user.tokenVersion !== claims.tv) {
      throw new HttpError(401, "Your session is no longer valid. Please sign in again.", "revoked_token");
    }
    req.user = { id: user.id, role: user.role, name: user.name, email: user.email, areaId: user.areaId };
    next();
  };
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw new HttpError(401, "Please sign in", "auth_required");
    if (!roles.includes(req.user.role)) throw new HttpError(403, "You don't have access to this", "forbidden");
    next();
  };
