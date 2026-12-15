import { pino } from "pino";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { ensureReferenceData } from "./db/reference.js";
import { runSchedulingJob } from "./services/scheduling.js";

async function main() {
  const config = loadConfig(); // throws (and exits) without a valid JWT_SECRET / DATABASE_URL
  const logger = pino({ level: config.LOG_LEVEL, transport: config.NODE_ENV === "development" ? { target: "pino-pretty" } : undefined });
  const { db, pool } = createDb(config.DATABASE_URL, config.DATABASE_SSL);
  if (config.MIGRATE_ON_START) {
    await runMigrations(db);
    logger.info("database migrations applied");
  }
  await ensureReferenceData(db); // inserts missing settings/levels/rules/areas; never overwrites edits

  const app = createApp({ config, db, logger });
  const server = app.listen(config.PORT, () => logger.info(`gateway listening on :${config.PORT}`));

  // Recurring pickups + day-before reminders. Idempotent, so running it on every instance/restart is safe.
  const job = () =>
    runSchedulingJob(db, config.APP_TIMEZONE)
      .then((r) => logger.info(r, "scheduling job done"))
      .catch((err) => logger.error({ err }, "scheduling job failed"));
  void job();
  const timer = setInterval(job, 3 * 3_600_000);
  timer.unref();

  const shutdown = () => {
    logger.info("shutting down");
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
