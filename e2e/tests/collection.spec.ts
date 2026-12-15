import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";
import { API_URL, api, asAdmin, asCollector, delhiDate, newHousehold, useSession } from "./helpers";

/**
 * The whole loop across three roles: a household books, the admin plans routes with the optimizer,
 * the collector records the stop, and the household gets points for it, sees a badge and redeems a reward.
 * It uses a day 15-29 days ahead (beyond the seeded pickups) that nobody has started collecting yet,
 * because a day can't be re-planned once collection starts.
 */
test("household books, admin plans routes, collector collects, household earns a badge and redeems a reward", async ({ browser }) => {
  const admin = await asAdmin();
  const name = `Kabir E2E ${Date.now().toString(36)}`;
  const h = await newHousehold("loop", name);

  let date = "";
  for (let d = 15; d < 30 && !date; d++) {
    const day = delhiDate(d);
    const { routes } = await api<{ routes: { status: string }[] }>(`/api/routes?date=${day}&areaId=${h.areaId}`, { token: admin.token });
    if (!routes.some((r) => r.status !== "planned")) date = day;
  }
  test.skip(!date, "Every test day in the booking window has already been collected; re-seed the database.");

  await api("/api/pickups", {
    token: h.token,
    body: { addressId: h.addressId, date, slot: "morning", categories: ["plastic", "paper"], estWeightKg: 6, notes: "Bags by the blue gate" },
  });

  // Admin plans the day in the browser.
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await useSession(adminPage, admin.token);
  await adminPage.goto("/admin/routes");
  await adminPage.getByLabel("Date").fill(date);
  await adminPage.getByLabel("Area").selectOption({ label: "Central" });
  await adminPage.getByRole("button", { name: /^(Re-)?[Pp]lan routes$/ }).click();
  await expect(adminPage.getByText("Planned distance")).toBeVisible({ timeout: 30_000 });
  const planned = await api<{ routes: { stops: { household: string }[] }[] }>(`/api/routes?date=${date}&areaId=${h.areaId}`, { token: admin.token });
  expect(planned.routes.flatMap((r) => r.stops.map((s) => s.household))).toContain(name);
  await adminCtx.close();

  // Collector records the stop.
  const collector = await asCollector();
  const crewCtx = await browser.newContext();
  const crewPage = await crewCtx.newPage();
  await useSession(crewPage, collector.token);
  await crewPage.goto("/collector");
  await crewPage.getByLabel("Date").fill(date);
  const stop = crewPage.getByRole("listitem").filter({ hasText: name });
  await expect(stop).toContainText("Bags by the blue gate");
  await stop.getByLabel("Weight (kg)").fill("5.5");
  await stop.getByLabel("Waste was sorted correctly").check();
  await stop.getByRole("button", { name: "Collected" }).click();
  await expect(stop).toContainText("Collected, 5.5 kg, sorted correctly");
  await crewCtx.close();

  // The household was paid for the pickup.
  const { pickups } = await api<{ pickups: { status: string; actualWeightKg: number }[] }>("/api/pickups?when=past", { token: h.token });
  expect(pickups[0]).toMatchObject({ status: "completed", actualWeightKg: 5.5 });
  const me = await api<{ balance: number }>("/api/rewards/me", { token: h.token });
  expect(me.balance).toBeGreaterThan(0);

  // A first scan earns the "First Scan" badge.
  const form = new FormData();
  form.set("image", new Blob([await fs.readFile(path.join(import.meta.dirname, "..", "fixtures", "bottle.jpg"))], { type: "image/jpeg" }), "bottle.jpg");
  expect((await fetch(`${API_URL}/api/scans`, { method: "POST", headers: { Authorization: `Bearer ${h.token}` }, body: form })).status).toBe(201);

  // A reward the household can afford, redeemed in the browser.
  const title = `E2E cloth bag ${Date.now().toString(36)}`;
  const { item } = await api<{ item: { id: string } }>("/api/admin/rewards/catalog", {
    token: admin.token,
    body: { title, partner: "E2E Eco Store", description: "Test reward for the end-to-end run", kind: "eco_store", costPoints: 5, stock: 1, expiresAt: null, minLevelId: null, active: true },
  });
  const page = await (await browser.newContext()).newPage();
  await useSession(page, h.token);
  page.on("dialog", (d) => d.accept());
  await page.goto("/rewards");
  await expect(page.getByRole("listitem").filter({ hasText: "First Scan" })).toContainText(/Earned/);
  await page.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: /^Redeem/ }).click();
  await expect(page.getByText(/Your coupon code is/)).toContainText(/WW-[A-Z2-9]{10}/);
  const after = await api<{ balance: number }>("/api/rewards/me", { token: h.token });
  const ledger = await api<{ entries: { delta: number; trigger: string }[] }>("/api/rewards/ledger", { token: h.token });
  expect(ledger.entries.find((e) => e.trigger === "redemption")?.delta).toBe(-5);
  expect(after.balance).toBeGreaterThanOrEqual(0);
  const { redemptions } = await api<{ redemptions: { reward: { title: string } }[] }>("/api/rewards/redemptions", { token: h.token });
  expect(redemptions.map((r) => r.reward.title)).toContain(title);
  // Hide the test reward from the demo catalog.
  await api(`/api/admin/rewards/catalog/${item.id}`, { token: admin.token, method: "PATCH", body: { active: false } });
});
