import { z } from "zod";

/**
 * All configuration comes from environment variables and is validated once at startup.
 * There are deliberately NO fallbacks for secrets: a missing or weak JWT_SECRET stops the process.
 */
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url("DATABASE_URL must be a postgres:// connection string"),
  DATABASE_SSL: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters (generate one, never reuse the old leaked secret)"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173,http://localhost:8080")
    .transform((s) => s.split(",").map((o) => o.trim()).filter(Boolean)),
  /** Public URL of the web app; hub QR codes link here (e.g. https://wastewise.example.com). */
  PUBLIC_WEB_URL: z.string().url().default("http://localhost:8080"),
  CLASSIFIER_URL: z.string().url().default("http://localhost:8001"),
  ROUTE_OPTIMIZER_URL: z.string().url().default("http://localhost:8002"),
  /** Shared secret sent to the classifier and route optimizer when they're on the public internet (e.g. Render free tier). */
  SERVICE_TOKEN: z.string().min(16).optional(),
  DOWNSTREAM_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  MIGRATE_ON_START: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  EMAIL_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Local day boundary for daily caps and streaks. */
  APP_TIMEZONE: z.string().default("Asia/Kolkata"),
  /** Where scan images are stored: "local" (a folder / Docker volume) or "supabase" (Supabase Storage). */
  STORAGE_DRIVER: z.enum(["local", "supabase"]).default("local"),
  UPLOAD_DIR: z.string().default("uploads"),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_BUCKET: z.string().default("scans"),
  /** Max login/register attempts per IP per 15 minutes. */
  AUTH_RATE_LIMIT: z.coerce.number().int().positive().default(20),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
});

export type Config = z.infer<typeof schema>;

const refined = schema.superRefine((c, ctx) => {
  if (c.STORAGE_DRIVER === "supabase" && (!c.SUPABASE_URL || !c.SUPABASE_SERVICE_ROLE_KEY)) {
    ctx.addIssue({ code: "custom", path: ["SUPABASE_URL"], message: "STORAGE_DRIVER=supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY" });
  }
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // An empty value (e.g. "SUPABASE_URL=" straight from .env.example) means "not set": use the default.
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ""));
  const parsed = refined.safeParse(set);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration, refusing to start:\n${problems}`);
  }
  if (/fallback|change-?me|secret$/i.test(parsed.data.JWT_SECRET)) {
    throw new Error("JWT_SECRET looks like a placeholder. Generate a random one.");
  }
  return parsed.data;
}
