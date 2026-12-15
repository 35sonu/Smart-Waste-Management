import { expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { asAdmin, asCollector, delhiDate, newHousehold, signIn, useSession } from "./helpers";

/** README screenshots of the seeded demo. Skipped unless SCREENSHOTS=1:  SCREENSHOTS=1 npx playwright test screenshots */
test.skip(!process.env.SCREENSHOTS, "Set SCREENSHOTS=1 to refresh docs/screenshots");
test.use({ viewport: { width: 1280, height: 820 } });

const out = (name: string) => path.join(import.meta.dirname, "..", "..", "docs", "screenshots", `${name}.png`);
async function shot(page: Page, name: string, url: string, ready: () => Promise<void>) {
  await page.goto(url);
  await ready();
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1200); // map tiles and chart animations
  await page.screenshot({ path: out(name) });
}

test("capture", async ({ browser }) => {
  test.setTimeout(180_000);
  const household = await signIn("household@wastewise.demo");
  const admin = await asAdmin();
  const collector = await asCollector();
  const ctx = async (token?: string, theme = "light") => {
    const c = await browser.newContext({ colorScheme: theme as "light" | "dark" });
    const p = await c.newPage();
    await p.addInitScript((t) => localStorage.setItem("ww_theme", t), theme);
    if (token) await useSession(p, token);
    return p;
  };

  let p = await ctx();
  await shot(p, "home", "/", async () => void (await expect(p.getByRole("heading").first()).toBeVisible()));
  await shot(p, "hubs", "/hubs", async () => void (await expect(p.locator(".leaflet-marker-icon, .marker-cluster").first()).toBeVisible()));

  p = await ctx(household.token);
  await shot(p, "household-dashboard", "/dashboard", async () => void (await expect(p.getByRole("heading", { name: /Hi,/ })).toBeVisible()));
  await shot(p, "schedule", "/schedule", async () => void (await expect(p.getByRole("radiogroup", { name: "Time slot" })).toBeVisible()));
  await shot(p, "rewards", "/rewards", async () => void (await expect(p.getByRole("heading", { name: "Rewards" })).toBeVisible()));

  const fresh = await newHousehold("shots", "Ananya Rao");
  p = await ctx(fresh.token);
  await p.goto("/sort");
  await p.getByLabel("Choose a photo").setInputFiles(path.join(import.meta.dirname, "..", "fixtures", "bottle.jpg"));
  await p.getByLabel(/Use my location/).uncheck();
  await p.getByRole("button", { name: "Scan item" }).click();
  await expect(p.getByRole("list", { name: "Score per category" })).toBeVisible({ timeout: 30_000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: out("sorting-assistant") });

  p = await ctx(admin.token);
  await shot(p, "admin-analytics", "/admin/analytics", async () => void (await expect(p.getByText("Pickups completed")).toBeVisible()));
  await p.locator(".leaflet-container").first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out("admin-heatmap") });
  await p.goto("/admin/routes");
  await p.getByLabel("Date").fill(delhiDate(-1));
  await p.getByLabel("Area").selectOption({ label: "Central" });
  await expect(p.getByText("Planned distance")).toBeVisible();
  await p.locator("h1").click(); // drop focus from the date field
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out("route-planning") });

  p = await ctx(collector.token, "dark");
  await p.goto("/collector");
  await p.getByLabel("Date").fill(delhiDate(-1));
  await expect(p.getByText(/stops done/)).toBeVisible();
  await p.locator("h1").click();
  await p.waitForTimeout(1500);
  await p.screenshot({ path: out("collector-route-dark") });
  await shot(p, "collector-dashboard-dark", "/dashboard", async () => void (await expect(p.getByRole("heading", { name: /Hi,/ })).toBeVisible()));
});
