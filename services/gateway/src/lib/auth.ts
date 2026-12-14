import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";

export const ROLES = ["household", "collector", "admin"] as const;
export type Role = (typeof ROLES)[number];

export interface TokenClaims {
  sub: string;
  role: Role;
  /** users.token_version at issue time; a mismatch means the token was revoked. */
  tv: number;
}

const BCRYPT_ROUNDS = 12;
// Compared against when the email does not exist, so a failed login takes the same time either way.
const DUMMY_HASH = bcrypt.hashSync("timing-equaliser-not-a-real-password", BCRYPT_ROUNDS);

export const hashPassword = (plain: string) => bcrypt.hash(plain, BCRYPT_ROUNDS);

export async function verifyPassword(plain: string, hash: string | null | undefined): Promise<boolean> {
  const ok = await bcrypt.compare(plain, hash ?? DUMMY_HASH);
  return Boolean(hash) && ok;
}

export function signToken(claims: TokenClaims, secret: string, expiresIn: string): string {
  return jwt.sign(claims, secret, { expiresIn: expiresIn as jwt.SignOptions["expiresIn"], algorithm: "HS256" });
}

export function verifyToken(token: string, secret: string): TokenClaims {
  const payload = jwt.verify(token, secret, { algorithms: ["HS256"] }) as jwt.JwtPayload;
  if (typeof payload.sub !== "string" || !ROLES.includes(payload.role) || typeof payload.tv !== "number") {
    throw new Error("Malformed token");
  }
  return { sub: payload.sub, role: payload.role, tv: payload.tv };
}

/** Human-friendly referral code without ambiguous characters (0/O, 1/I). */
export function newReferralCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join("");
}
