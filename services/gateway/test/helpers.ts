import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { pino } from "pino";
import request from "supertest";
import { createApp, type AppDeps } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createDb, type Db } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { ensureReferenceData } from "../src/db/reference.js";
import { areas, users } from "../src/db/schema.js";
import { hashPassword } from "../src/lib/auth.js";

/** Separate database so tests never touch development data. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://wastewise:wastewise@localhost:55432/wastewise_test";

async function ensureDatabase(url: string) {
  const target = new URL(url);
  const dbName = target.pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  const exists = await client.query("select 1 from pg_database where datname = $1", [dbName]);
  if (!exists.rowCount) await client.query(`create database "${dbName}"`);
  await client.end();
}

export async function setupTestApp(overrides: Record<string, string> = {}, services: Pick<AppDeps, "storage" | "classifier" | "optimizer"> = {}) {
  await ensureDatabase(TEST_DATABASE_URL);
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    JWT_SECRET: "test-only-Zq8vN2kR5tW9yB3mC6xF1hJ4pL7sD0gA",
    AUTH_RATE_LIMIT: "1000",
    CLASSIFIER_URL: "http://127.0.0.1:9",
    ROUTE_OPTIMIZER_URL: "http://127.0.0.1:9",
    ...overrides,
  });
  const { db, pool } = createDb(config.DATABASE_URL, false);
  await runMigrations(db);
  const app = createApp({ config, db, logger: pino({ level: "silent" }), ...services });
  return { app, db, pool, config };
}

export async function resetDb(db: Db) {
  const { rows } = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public'`);
  await db.execute(sql.raw(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`));
  await ensureReferenceData(db); // the same levels, rules, settings and areas production gets
  const [area] = await db.select().from(areas).where(eq(areas.name, "Central"));
  return { area };
}

/** Creates a user directly in the DB (for staff roles that can't self-register). */
export async function createUser(db: Db, role: "household" | "collector" | "admin", email = `${role}@test.local`, password = "Passw0rd!") {
  const [u] = await db
    .insert(users)
    .values({ name: `Test ${role}`, email, role, passwordHash: await hashPassword(password), referralCode: Math.random().toString(36).slice(2, 10).toUpperCase().padEnd(8, "X") })
    .returning();
  return { ...u, password };
}

export async function login(app: Parameters<typeof request>[0], email: string, password: string) {
  const res = await request(app).post("/api/auth/login").send({ email, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}
