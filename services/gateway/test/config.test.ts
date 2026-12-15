import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const base = { DATABASE_URL: "postgres://u:p@localhost:5432/db" };
const strong = "x".repeat(10) + "Q7v9sLk2pR8tWm4nZb6yHc1dFg3jKe5a"; // 42 chars, no placeholder words

describe("loadConfig", () => {
  it("refuses to start without JWT_SECRET (no fallback secret)", () => {
    expect(() => loadConfig({ ...base })).toThrow(/JWT_SECRET/);
  });
  it("rejects short secrets", () => {
    expect(() => loadConfig({ ...base, JWT_SECRET: "short" })).toThrow(/at least 32/);
  });
  it("rejects placeholder-looking secrets even if long", () => {
    expect(() => loadConfig({ ...base, JWT_SECRET: "fallback-secret-fallback-secret-fallback" })).toThrow(/placeholder/);
  });
  it("requires DATABASE_URL", () => {
    expect(() => loadConfig({ JWT_SECRET: strong })).toThrow(/DATABASE_URL/);
  });
  it("accepts a strong secret and applies defaults", () => {
    const c = loadConfig({ ...base, JWT_SECRET: strong });
    expect(c.PORT).toBe(4000);
    expect(c.EMAIL_ENABLED).toBe(false);
    expect(c.CORS_ORIGINS).toContain("http://localhost:5173");
  });
});

/** Parses .env.example the way docker compose / dotenv would. */
function exampleEnv(): Record<string, string> {
  const text = fs.readFileSync(path.join(import.meta.dirname, "..", ".env.example"), "utf8");
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

it("starts from .env.example once JWT_SECRET is set (empty values fall back to defaults)", () => {
  const c = loadConfig({ ...exampleEnv(), JWT_SECRET: "a".repeat(20) + "0123456789abcdefXYZ" });
  expect(c.STORAGE_DRIVER).toBe("local");
  expect(c.SUPABASE_URL).toBeUndefined();
  expect(c.SERVICE_TOKEN).toBeUndefined();
  expect(c.APP_TIMEZONE).toBe("Asia/Kolkata");
});

it("still refuses to start without a JWT secret, even when the line is present but empty", () => {
  expect(() => loadConfig({ ...exampleEnv(), JWT_SECRET: "" })).toThrow(/JWT_SECRET/);
});

it("still checks Supabase settings when Supabase storage is chosen", () => {
  expect(() => loadConfig({ ...exampleEnv(), JWT_SECRET: "b".repeat(40), STORAGE_DRIVER: "supabase" })).toThrow(/SUPABASE/);
});
