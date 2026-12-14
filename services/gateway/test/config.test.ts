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
