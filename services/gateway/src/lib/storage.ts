import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { Config } from "../config.js";
import { fetchWithRetry } from "./http.js";

/**
 * Object storage for scan images. Keys look like "scans/<userId>/<scanId>.jpg".
 * Images are never public: clients get short-lived signed URLs.
 */
export interface Storage {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  /** A URL the browser can load for `ttlSeconds`. Relative ("/api/files/...") for local storage. */
  signedUrl(key: string, ttlSeconds?: number): Promise<string>;
}

const SAFE_KEY = /^[a-z0-9][a-z0-9/_-]*\.(jpg|jpeg|png|webp)$/i;

export function assertSafeKey(key: string) {
  if (!SAFE_KEY.test(key) || key.includes("..") || key.includes("//")) throw new Error(`Unsafe storage key: ${key}`);
}

/** Files on disk (a Docker volume in compose), served by GET /api/files/* with an HMAC signature. */
export class LocalStorage implements Storage {
  constructor(
    private dir: string,
    private secret: string,
  ) {}

  async put(key: string, data: Buffer) {
    assertSafeKey(key);
    const file = path.join(this.dir, key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
  }

  sign(key: string, exp: number) {
    return crypto.createHmac("sha256", this.secret).update(`file:${key}:${exp}`).digest("base64url");
  }

  async signedUrl(key: string, ttlSeconds = 3600) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `/api/files/${key}?exp=${exp}&sig=${this.sign(key, exp)}`;
  }

  /** Returns the file path if the signature is valid and unexpired, otherwise null. */
  verify(key: string, exp: string, sig: string): string | null {
    try {
      assertSafeKey(key);
    } catch {
      return null;
    }
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now() / 1000) return null;
    const expected = Buffer.from(this.sign(key, expNum));
    const given = Buffer.from(String(sig));
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    return path.join(this.dir, key);
  }
}

/** Supabase Storage via its REST API (private bucket + signed URLs). */
export class SupabaseStorage implements Storage {
  constructor(
    private url: string,
    private key: string,
    private bucket: string,
    private timeoutMs: number,
  ) {}

  private headers(extra: Record<string, string> = {}) {
    return { Authorization: `Bearer ${this.key}`, apikey: this.key, ...extra };
  }

  async put(key: string, data: Buffer, contentType: string) {
    assertSafeKey(key);
    const res = await fetchWithRetry(`${this.url}/storage/v1/object/${this.bucket}/${key}`, {
      method: "POST",
      headers: this.headers({ "Content-Type": contentType, "x-upsert": "true" }),
      body: new Uint8Array(data),
      timeoutMs: this.timeoutMs,
    });
    if (!res.ok) throw new Error(`Supabase upload failed: ${res.status} ${await res.text()}`);
  }

  async signedUrl(key: string, ttlSeconds = 3600) {
    const res = await fetchWithRetry(`${this.url}/storage/v1/object/sign/${this.bucket}/${key}`, {
      method: "POST",
      headers: this.headers({ "Content-Type": "application/json" }),
      body: JSON.stringify({ expiresIn: ttlSeconds }),
      timeoutMs: this.timeoutMs,
    });
    if (!res.ok) throw new Error(`Supabase sign failed: ${res.status}`);
    const { signedURL } = (await res.json()) as { signedURL: string };
    return `${this.url}/storage/v1${signedURL}`;
  }
}

export function createStorage(config: Config): Storage {
  if (config.STORAGE_DRIVER === "supabase") {
    return new SupabaseStorage(config.SUPABASE_URL!, config.SUPABASE_SERVICE_ROLE_KEY!, config.SUPABASE_BUCKET, config.DOWNSTREAM_TIMEOUT_MS);
  }
  return new LocalStorage(path.resolve(config.UPLOAD_DIR), config.JWT_SECRET);
}
