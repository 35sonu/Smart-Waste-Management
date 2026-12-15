import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { asAdmin, asCollector, newHousehold, useSession } from "./helpers";

/** Fails on serious or critical WCAG 2.1 A/AA problems (soft, so one run reports every page). The Leaflet map is third-party drawing. */
async function audit(page: Page, path: string, ready: string | RegExp) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: ready }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude(".leaflet-container")
    .analyze();
  const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const summary = bad.map((v) => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 6).map((n) => `${n.target.join(" ")}  ${(n.any[0]?.message ?? "").slice(0, 140)}  ${n.html.slice(0, 90)}`).join("\n  ")}`);
  expect.soft(summary, `${path}\n${summary.join("\n")}`).toEqual([]);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`${theme} mode`, () => {
    test.use({ colorScheme: theme });
    test.beforeEach(async ({ page }) => page.addInitScript((t) => localStorage.setItem("ww_theme", t), theme));

    test("public pages", async ({ page }) => {
      await audit(page, "/", /.+/);
      await audit(page, "/login", "Sign in");
      await audit(page, "/register", /Create/);
      await audit(page, "/hubs", /hubs/i);
    });

    test("household pages", async ({ page }) => {
      const h = await newHousehold(`a11y-${theme}`);
      await useSession(page, h.token);
      await audit(page, "/dashboard", /Hi,/);
      await audit(page, "/schedule", "Schedule a pickup");
      await audit(page, "/sort", /Sorting Assistant/);
      await audit(page, "/rewards", "Rewards");
      await audit(page, "/community", /Community/);
    });

    test("staff pages", async ({ page, context }) => {
      const admin = await asAdmin();
      await useSession(page, admin.token);
      await audit(page, "/admin/analytics", "Analytics");
      await audit(page, "/admin/routes", "Route planning");
      await audit(page, "/admin/hubs", /hubs/i);
      await audit(page, "/admin/rewards", "Rewards and community");
      await context.clearCookies();
      const collector = await asCollector();
      const crew = await context.newPage();
      await useSession(crew, collector.token);
      await audit(crew, "/dashboard", /Hi,/);
      await audit(crew, "/collector", "My route");
    });
  });
}
