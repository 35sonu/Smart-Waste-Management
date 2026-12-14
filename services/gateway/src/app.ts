import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "pino";
import { ZodError } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import { HttpError } from "./lib/http.js";
import { areasRouter } from "./routes/areas.js";
import { authRouter } from "./routes/auth.js";
import { healthRouter } from "./routes/health.js";
import { usersRouter } from "./routes/users.js";

export interface AppDeps {
  config: Config;
  db: Db;
  logger: Logger;
}

export function createApp(deps: AppDeps) {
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

  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      return res.status(400).json({ error: "Invalid request", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
    req.log.error({ err }, "unhandled error");
    res.status(500).json({ error: "Something went wrong" });
  });
  return app;
}
