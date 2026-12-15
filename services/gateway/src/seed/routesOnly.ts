/** Adds route history for past seeded days (run after the seed when the optimizer wasn't available). */
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { HttpRouteOptimizer } from "../services/optimizer.js";
import { seedPastRoutes } from "./pastRoutes.js";

const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL, config.DATABASE_SSL);
seedPastRoutes(db, new HttpRouteOptimizer(config.ROUTE_OPTIMIZER_URL, 30_000, config.SERVICE_TOKEN), config.APP_TIMEZONE)
  .then((r) => console.log("Route history:", r))
  .catch((e) => {
    console.error((e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
