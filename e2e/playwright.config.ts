import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the running Docker stack (web on :8080, gateway on :4000) with the demo seed loaded.
 * Start it with:  docker compose -f docker-compose.yml -f docker-compose.e2e.yml up -d --build
 * and seed it, then:  E2E_DEMO_PASSWORD=<SEED_DEMO_PASSWORD> npm test
 * Each test creates its own household, so runs don't depend on each other.
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false, // one shared database; keeps route planning and leaderboards predictable
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  // "github" turns failures into annotations on the CI run.
  reporter: process.env.CI ? [["github"], ["list"], ["html", { open: "never" }]] : [["list"]],
  globalSetup: "./global-setup.ts",
  use: {
    baseURL: process.env.E2E_WEB_URL ?? "http://localhost:8080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 } } }],
});
