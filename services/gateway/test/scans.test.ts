import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hubMaterials, hubs, scans } from "../src/db/schema.js";
import { HttpError } from "../src/lib/http.js";
import { LocalStorage } from "../src/lib/storage.js";
import type { Classifier, ClassifierResult } from "../src/services/classifier.js";
import { createUser, login, resetDb, setupTestApp } from "./helpers.js";

class FakeClassifier implements Classifier {
  next: Partial<ClassifierResult> = {};
  down = false;
  received: Buffer[] = [];
  async classify(jpeg: Buffer): Promise<ClassifierResult> {
    if (this.down) throw new HttpError(503, "The sorting assistant is unavailable right now.", "classifier_unavailable");
    this.received.push(jpeg);
    return {
      category: "plastic",
      group: "recyclable",
      confidence: 0.92,
      scores: { plastic: 0.92, paper: 0.02, glass: 0.02, metal: 0.02, organic: 0.01, other: 0.01 },
      coverage: 1,
      model_version: "fake-v1",
      latency_ms: 12,
      ...this.next,
    };
  }
  async modelInfo() {
    return { model_version: "fake-v1", test_accuracy: 0.9 };
  }
}

let ctx: Awaited<ReturnType<typeof setupTestApp>>;
let dir: string;
const classifier = new FakeClassifier();
let token: string;
let photo: Buffer;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "ww-scans-"));
  ctx = await setupTestApp({}, { classifier, storage: new LocalStorage(dir, "test-signing-secret") });
  photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#3a7" } }).jpeg().toBuffer();
});
afterAll(async () => {
  await ctx.pool.end();
  await fs.rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await resetDb(ctx.db);
  classifier.next = {};
  classifier.down = false;
  const u = await createUser(ctx.db, "household");
  token = await login(ctx.app, u.email, u.password);
});

const scan = (file: Buffer = photo, fields: Record<string, string> = {}) => {
  const req = request(ctx.app).post("/api/scans").set("Authorization", `Bearer ${token}`);
  for (const [k, v] of Object.entries(fields)) req.field(k, v);
  return req.attach("image", file, "photo.jpg");
};

describe("POST /api/scans", () => {
  it("classifies, stores the image, records the scan and awards points", async () => {
    const res = await scan();
    expect(res.status).toBe(201);
    expect(res.body.scan).toMatchObject({ category: "plastic", group: "recyclable", modelVersion: "fake-v1", needsConfirmation: false, pointsAwarded: 5 });
    expect(res.body.points).toMatchObject({ awarded: 5, balance: 5, reason: null });
    // The classifier got the normalised (resized) JPEG, not the raw upload.
    const meta = await sharp(classifier.received.at(-1)!).metadata();
    expect(meta.format).toBe("jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1024);
    // Signed thumbnail link works; a tampered one doesn't.
    const thumb = await request(ctx.app).get(res.body.scan.thumbnailUrl);
    expect(thumb.status).toBe(200);
    expect(thumb.headers["content-type"]).toContain("image/jpeg");
    expect((await request(ctx.app).get(res.body.scan.thumbnailUrl.replace(/sig=./, "sig=x"))).status).toBe(403);
  });

  it("strips EXIF metadata (e.g. GPS) from stored images", async () => {
    const withExif = await sharp(photo).withExif({ IFD0: { Artist: "secret-person" } }).jpeg().toBuffer();
    const res = await scan(withExif);
    const stored = await request(ctx.app).get(res.body.scan.imageUrl).buffer(true);
    expect((await sharp(stored.body).metadata()).exif).toBeUndefined();
  });

  it("asks the user to confirm low-confidence results", async () => {
    classifier.next = { category: "other", group: "non_recyclable", confidence: 0.31 };
    const res = await scan();
    expect(res.body.scan.needsConfirmation).toBe(true);
  });

  it("caps scan points per day", async () => {
    for (let i = 0; i < 10; i++) await scan();
    const res = await scan();
    expect(res.status).toBe(201);
    expect(res.body.points).toMatchObject({ awarded: 0, reason: "daily_cap", balance: 50 });
  });

  it("returns the nearest hub that accepts the category when a location is sent", async () => {
    const [near, far, wrong] = await ctx.db
      .insert(hubs)
      .values([
        { name: "Near Hub", address: "A", lat: 28.63, lng: 77.22, qrSecret: "a" },
        { name: "Far Hub", address: "B", lat: 28.70, lng: 77.10, qrSecret: "b" },
        { name: "Glass Only", address: "C", lat: 28.631, lng: 77.217, qrSecret: "c" },
      ])
      .returning();
    await ctx.db.insert(hubMaterials).values([
      { hubId: near.id, category: "plastic" },
      { hubId: far.id, category: "plastic" },
      { hubId: wrong.id, category: "glass" },
    ]);
    const res = await scan(photo, { lat: "28.6315", lng: "77.2167" });
    expect(res.body.nearestHub).toMatchObject({ name: "Near Hub" });
    expect(res.body.nearestHub.distanceKm).toBeLessThan(1);
    expect(res.body.nearestHub.directionsUrl).toContain("google.com/maps/dir");
  });

  it("rejects non-images (422), oversized files (413) and missing files (400)", async () => {
    expect((await scan(Buffer.from("not an image"))).status).toBe(422);
    expect((await scan(Buffer.alloc(5 * 1024 * 1024 + 10, 1))).status).toBe(413);
    expect((await request(ctx.app).post("/api/scans").set("Authorization", `Bearer ${token}`)).status).toBe(400);
  });

  it("reports the classifier being down as 503 and saves nothing", async () => {
    classifier.down = true;
    const res = await scan();
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("classifier_unavailable");
    expect(await ctx.db.select().from(scans)).toHaveLength(0);
  });

  it("requires sign-in", async () => {
    expect((await request(ctx.app).post("/api/scans").attach("image", photo, "p.jpg")).status).toBe(401);
  });

  it("does not award points to staff", async () => {
    const admin = await createUser(ctx.db, "admin");
    token = await login(ctx.app, admin.email, admin.password);
    const res = await scan();
    expect(res.status).toBe(201);
    expect(res.body.points).toBeNull();
  });
});

describe("history, feedback and guide", () => {
  it("lists only the user's own scans, filtered by final category", async () => {
    await scan();
    classifier.next = { category: "organic", group: "organic" };
    await scan();
    const other = await createUser(ctx.db, "household", "other@test.local");
    const otherToken = await login(ctx.app, other.email, other.password);
    await request(ctx.app).post("/api/scans").set("Authorization", `Bearer ${otherToken}`).attach("image", photo, "p.jpg");

    const all = await request(ctx.app).get("/api/scans").set("Authorization", `Bearer ${token}`);
    expect(all.body.total).toBe(2);
    const organic = await request(ctx.app).get("/api/scans?group=organic").set("Authorization", `Bearer ${token}`);
    expect(organic.body.scans.map((s: { category: string }) => s.category)).toEqual(["organic"]);
  });

  it("stores corrections for retraining and uses them as the final category", async () => {
    classifier.next = { category: "other", group: "non_recyclable", confidence: 0.3 };
    const { body } = await scan();
    const fb = await request(ctx.app).post(`/api/scans/${body.scan.id}/feedback`).set("Authorization", `Bearer ${token}`).send({ category: "paper" });
    expect(fb.body.scan).toMatchObject({ category: "other", correctedCategory: "paper", finalCategory: "paper", needsConfirmation: false });
    const [row] = await ctx.db.select().from(scans).where(eq(scans.id, body.scan.id));
    expect(row.correctedCategory).toBe("paper");
    const paper = await request(ctx.app).get("/api/scans?category=paper").set("Authorization", `Bearer ${token}`);
    expect(paper.body.total).toBe(1);
  });

  it("can't give feedback on someone else's scan", async () => {
    const { body } = await scan();
    const other = await createUser(ctx.db, "household", "other@test.local");
    const otherToken = await login(ctx.app, other.email, other.password);
    const res = await request(ctx.app).post(`/api/scans/${body.scan.id}/feedback`).set("Authorization", `Bearer ${otherToken}`).send({ category: "paper" });
    expect(res.status).toBe(404);
  });

  it("serves the sorting guide from settings and exports corrections to admins only", async () => {
    const guide = await request(ctx.app).get("/api/scans/guide");
    expect(guide.body.guide.organic.bin.name).toContain("Green");
    expect(guide.body.lowConfidenceThreshold).toBe(0.6);
    expect((await request(ctx.app).get("/api/scans/corrections.csv").set("Authorization", `Bearer ${token}`)).status).toBe(403);
    const admin = await createUser(ctx.db, "admin");
    const adminToken = await login(ctx.app, admin.email, admin.password);
    const csv = await request(ctx.app).get("/api/scans/corrections.csv").set("Authorization", `Bearer ${adminToken}`);
    expect(csv.status).toBe(200);
    expect(csv.text.split("\n")[0]).toContain("predicted,corrected");
  });
});
