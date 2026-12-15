import { expect, test } from "@playwright/test";
import path from "node:path";
import { api, asAdmin, E2E_PASSWORD, alwaysOpenHub, newHousehold, uniqueEmail, useSession } from "./helpers";

test("a new resident signs up, lands on their dashboard and can sign out and back in", async ({ page }) => {
  const email = uniqueEmail("signup");
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Meera Iyer");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("main").getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: /Hi, Meera/ })).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto("/rewards");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("main").getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/rewards$/); // back to the page they wanted
});

test("books a one-off pickup and sees it in upcoming pickups", async ({ page }) => {
  const h = await newHousehold("book");
  await useSession(page, h.token);
  await page.goto("/schedule");

  const booking = page.getByRole("form", { name: "Book a pickup" });
  await booking.getByRole("option").nth(3).click(); // three days ahead, well past the cut-off
  await booking.getByRole("radio").and(page.locator(":enabled")).first().click();
  await booking.getByRole("button", { name: /^Book / }).click();
  await expect(booking.getByText(/^Booked for/)).toBeVisible();

  const { pickups } = await api<{ pickups: { status: string }[] }>("/api/pickups?when=upcoming", { token: h.token });
  expect(pickups).toHaveLength(1);
  expect(pickups[0].status).toBe("scheduled");
  await expect(page.getByRole("button", { name: "Reschedule" })).toBeVisible();
});

test("scans a photo with the Sorting Assistant and earns points", async ({ page }) => {
  const h = await newHousehold("scan");
  await useSession(page, h.token);
  await page.goto("/sort");

  await page.getByLabel("Choose a photo").setInputFiles(path.join(import.meta.dirname, "..", "fixtures", "bottle.jpg"));
  await page.getByLabel(/Use my location/).uncheck();
  await page.getByRole("button", { name: "Scan item" }).click();

  await expect(page.getByRole("list", { name: "Score per category" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/\+\d+ points · balance \d+/)).toBeVisible();
  const { scans } = await api<{ scans: unknown[] }>("/api/scans", { token: h.token });
  expect(scans).toHaveLength(1);
});

test("checks in at a hub from its QR poster, once per day", async ({ page }) => {
  const admin = await asAdmin();
  const hub = await alwaysOpenHub(admin.token, `E2E QR hub ${Date.now().toString(36)}`);
  const h = await newHousehold("qr");
  await useSession(page, h.token);

  await page.goto(hub.qrPath);
  await page.getByRole("button", { name: "Check in at this hub" }).click();
  await expect(page.getByText(/\+15 points/)).toBeVisible();

  await page.goto(hub.qrPath);
  await page.getByRole("button", { name: "Check in at this hub" }).click();
  await expect(page.getByRole("alert")).toContainText(/already/i);
  await hub.hide();
});

test("the Rewards page shows the balance and the history behind it", async ({ page }) => {
  const admin = await asAdmin();
  const hub = await alwaysOpenHub(admin.token, `E2E rewards hub ${Date.now().toString(36)}`);
  const h = await newHousehold("rewards");
  await api(`/api/hubs/${hub.id}/check-in`, { token: h.token, body: { code: new URLSearchParams(hub.qrPath.split("?")[1]).get("code") } });

  await useSession(page, h.token);
  await page.goto("/rewards");
  await expect(page.getByRole("heading", { name: "Rewards" })).toBeVisible();
  const history = page.getByRole("table").filter({ hasText: "Balance" });
  await expect(history.getByRole("row")).toHaveCount(2); // header + the check-in
  await expect(history).toContainText("15");
  await hub.hide();
});
