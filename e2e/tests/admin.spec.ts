import { expect, test } from "@playwright/test";
import fs from "node:fs/promises";
import { API_URL, CENTRAL, api, asAdmin, newHousehold, useSession } from "./helpers";

test("analytics shows live KPIs, charts with table views, and exports a CSV", async ({ page }) => {
  const admin = await asAdmin();
  await useSession(page, admin.token);
  await page.goto("/admin/analytics");

  await expect(page.getByRole("heading", { name: "Analytics" })).toBeVisible();
  await expect(page.getByText("Pickups completed")).toBeVisible();
  await page.getByRole("tab", { name: "Last 7 days" }).click();

  const perDay = page.locator("section").filter({ has: page.getByRole("heading", { name: "Pickups per day" }) });
  await perDay.getByRole("tablist", { name: "Pickups per day view" }).getByRole("tab", { name: "table" }).click();
  await expect(perDay.getByRole("table")).toBeVisible();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Pickups", exact: true }).click()]);
  expect(download.suggestedFilename()).toMatch(/pickups.*\.csv$/);
  const csv = await fs.readFile((await download.path())!, "utf8");
  const [header, ...rows] = csv.replace(/^﻿/, "").trim().split(/\r?\n/);
  expect(header).toContain("id");
  expect(header).not.toMatch(/email|name|address/i); // IDs only
  expect(rows.length).toBeGreaterThan(0);
});

test("admin verifies a dumping report and the reporter is paid once", async ({ page }) => {
  const admin = await asAdmin();
  const h = await newHousehold("report");
  const description = `E2E: rubble dumped on the footpath ${Date.now().toString(36)}`;
  const form = new FormData();
  form.set("description", description);
  form.set("lat", String(CENTRAL.lat));
  form.set("lng", String(CENTRAL.lng));
  const res = await fetch(`${API_URL}/api/community/reports`, { method: "POST", headers: { Authorization: `Bearer ${h.token}` }, body: form });
  expect(res.status).toBe(201);

  await useSession(page, admin.token);
  await page.goto("/admin/rewards");
  const card = page.getByRole("listitem").filter({ hasText: description });
  await card.getByRole("button", { name: "Verify" }).click();
  await expect(card).toHaveCount(0); // leaves the "waiting for review" queue

  const before = await api<{ balance: number }>("/api/rewards/me", { token: h.token });
  expect(before.balance).toBeGreaterThan(0);
  const { reports } = await api<{ reports: { description: string; status: string }[] }>("/api/community/reports/mine", { token: h.token });
  expect(reports.find((r) => r.description === description)?.status).toBe("verified");
});

test("roles are enforced in the browser and by the API", async ({ page }) => {
  const h = await newHousehold("access");
  await useSession(page, h.token);
  for (const path of ["/admin/analytics", "/admin/routes", "/collector"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/forbidden$/);
  }
  for (const path of ["/api/analytics/overview", "/api/routes?date=2026-12-20", "/api/hubs/admin/all"]) {
    const res = await fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${h.token}` } });
    expect(res.status, path).toBe(403);
  }
  const anon = await fetch(`${API_URL}/api/dashboard/me`);
  expect(anon.status).toBe(401);
});
