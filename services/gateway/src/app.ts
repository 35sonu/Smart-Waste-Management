import cors from "cors";
import multer from "multer";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "pino";
import { ZodError } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { HttpError } from "./lib/http.js";
import { createStorage, type Storage } from "./lib/storage.js";
import { areasRouter } from "./routes/areas.js";
import { addressesRouter } from "./routes/addresses.js";
import { adminRewardsRouter } from "./routes/adminRewards.js";
import { analyticsRouter } from "./routes/analytics.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { communityRouter } from "./routes/community.js";
import { notificationsRouter } from "./routes/notifications.js";
import { rewardsRouter } from "./routes/rewards.js";
import { authRouter } from "./routes/auth.js";
import { filesRouter } from "./routes/files.js";
import { healthRouter } from "./routes/health.js";
import { hubsRouter } from "./routes/hubs.js";
import { pickupsRouter } from "./routes/pickups.js";
import { routesRouter } from "./routes/routes.js";
import { vehiclesRouter } from "./routes/vehicles.js";
import { scansRouter } from "./routes/scans.js";
import { usersRouter } from "./routes/users.js";
import { HttpClassifier, type Classifier } from "./services/classifier.js";
import { HttpRouteOptimizer, type RouteOptimizer } from "./services/optimizer.js";

export interface AppDeps {
  config: Config;
  db: Db;
  logger: Logger;
  /** Injectable for tests; built from config otherwise. */
  storage?: Storage;
  classifier?: Classifier;
  optimizer?: RouteOptimizer;
}

/** AppDeps with every service resolved. */
export type AppContext = Required<AppDeps>;

export function createApp(input: AppDeps) {
  const deps: AppContext = {
    ...input,
    storage: input.storage ?? createStorage(input.config),
    classifier: input.classifier ?? new HttpClassifier(input.config.CLASSIFIER_URL, input.config.DOWNSTREAM_TIMEOUT_MS, input.config.SERVICE_TOKEN),
    optimizer: input.optimizer ?? new HttpRouteOptimizer(input.config.ROUTE_OPTIMIZER_URL, input.config.DOWNSTREAM_TIMEOUT_MS, input.config.SERVICE_TOKEN),
  };
  const { config, logger } = deps;
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(cors({ origin: config.CORS_ORIGINS, credentials: true }));
  app.use(
    pinoHttp({
      logger,
      autoLogging: { ignore: (req) => req.url === "/health" },
      // Never log credentials or tokens.
      redact: ["req.headers.authorization", "req.body.password", "req.body.currentPassword", "req.body.newPassword"],
    }),
  );
  app.use(express.json({ limit: "200kb" }));
  app.use("/api", rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-8", legacyHeaders: false }));

  app.use(healthRouter(deps));
  app.use("/api/auth", authRouter(deps));
  app.use("/api/users", usersRouter(deps));
  app.use("/api/areas", areasRouter(deps));
  app.use("/api/scans", scansRouter(deps));
  app.use("/api/addresses", addressesRouter(deps));
  app.use("/api/pickups", pickupsRouter(deps));
  app.use("/api/routes", routesRouter(deps));
  app.use("/api/vehicles", vehiclesRouter(deps));
  app.use("/api/hubs", hubsRouter(deps));
  app.use("/api/rewards", rewardsRouter(deps));
  app.use("/api/admin/rewards", adminRewardsRouter(deps));
  app.use("/api/community", communityRouter(deps));
  app.use("/api/notifications", notificationsRouter(deps));
  app.use("/api/dashboard", dashboardRouter(deps));
  app.use("/api/analytics", analyticsRouter(deps));
  app.use("/api/files", filesRouter(deps));

  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: "Invalid request", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      return res.status(tooBig ? 413 : 400).json({ error: tooBig ? "Photos must be 5 MB or smaller" : err.message, code: err.code });
    }
    // body-parser errors (malformed JSON, body too large) carry their own 4xx status.
    const status = (err as { status?: number; type?: string }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      const tooLarge = (err as { type?: string }).type === "entity.too.large";
      return res.status(status).json({ error: tooLarge ? "Request is too large" : "Malformed request body", code: tooLarge ? "too_large" : "bad_json" });
    }
    req.log.error({ err }, "unhandled error");
    res.status(500).json({ error: "Something went wrong" });
  });
  return app;
}
