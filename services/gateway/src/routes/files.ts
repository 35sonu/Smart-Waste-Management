import { Router } from "express";
import type { AppContext } from "../app.js";
import { LocalStorage } from "../lib/storage.js";

/**
 * GET /api/files/<key>?exp=&sig= serves locally stored images behind an HMAC-signed, expiring link
 * (an <img> tag can't send the Authorization header). Not mounted when Supabase Storage is used.
 */
export function filesRouter({ storage }: AppContext) {
  const router = Router();
  if (!(storage instanceof LocalStorage)) return router;
  router.get(/^\/(.+)$/, (req, res) => {
    const key = (req.params as Record<string, string>)[0];
    const file = storage.verify(key, String(req.query.exp ?? ""), String(req.query.sig ?? ""));
    if (!file) return res.status(403).json({ error: "Link expired or invalid" });
    // The web app may run on another origin (e.g. Render static site), so allow cross-origin <img> loads.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.sendFile(file, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: "Not found" });
    });
  });
  return router;
}
