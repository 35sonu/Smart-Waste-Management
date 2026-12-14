import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { createDb, type Db } from "./client.js";

// Works from src/ (tsx) and dist/ (node): migrations are copied next to the compiled file.
const migrationsFolder = path.join(path.dirname(fileURLToPath(import.meta.url)), "migrations");

export async function runMigrations(db: Db) {
  await migrate(db, { migrationsFolder });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const config = loadConfig();
  const { db, pool } = createDb(config.DATABASE_URL, config.DATABASE_SSL);
  runMigrations(db)
    .then(() => console.log("Migrations applied"))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
