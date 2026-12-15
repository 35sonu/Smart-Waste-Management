import { expect, test } from "@playwright/test";
import { api, asAdmin, asCollector, delhiDate, newHousehold, useSession } from "./helpers";

/**
 * The whole loop across three roles: a household books, the admin plans routes with the optimizer,
 * the collector records the stop, and the household gets points for it.
 * It uses a day 15-29 days ahead (beyond the seeded pickups) that nobody has started collecting yet,
 * because a day can't be re-planned once collection starts.
 */
test("household books, admin plans routes, collector collects, household is rewarded", async ({ browser }) => {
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

  // The household sees it.
  const { pickups } = await api<{ pickups: { status: string; actualWeightKg: number }[] }>("/api/pickups?when=past", { token: h.token });
  expect(pickups[0]).toMatchObject({ status: "completed", actualWeightKg: 5.5 });
  const me = await api<{ balance: number }>("/api/rewards/me", { token: h.token });
  expect(me.balance).toBeGreaterThan(0);
});
