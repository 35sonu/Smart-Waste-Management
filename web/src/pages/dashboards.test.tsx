import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { demoUser, mockApi, renderAt } from "../test-utils";
import AdminAnalytics from "./AdminAnalytics";
import Dashboard from "./Dashboard";

vi.mock("../components/analytics/DensityMap", () => ({
  default: ({ cells }: { cells: unknown[] }) => <p>{cells.length} map cells</p>,
  DensityLegend: () => null,
}));

const me = (role: "household" | "collector" | "admin") => (url: string) =>
  url.endsWith("/api/auth/me") ? { body: { user: demoUser(role) } } : undefined;
const weeks = Array.from({ length: 12 }, (_, i) => ({
  week: `2026-09-${String(28 + i).padStart(2, "0")}`.replace(/09-(3[2-9]|4\d)/, "10-01"),
  scans: i === 11 ? 3 : 0,
  pickups: i === 11 ? 1 : 0,
  hubVisits: 0,
  points: i === 11 ? 35 : 0,
}));

beforeEach(() => localStorage.setItem("ww_token", "t"));
afterEach(() => vi.unstubAllGlobals());

it("household dashboard combines wallet, activity, next pickups and rank", async () => {
  mockApi(
    me("household"),
    (url) =>
      url.endsWith("/api/dashboard/me")
        ? {
            body: {
              weeks,
              upcoming: [
                {
                  id: "p1",
                  date: "2026-12-17",
                  slot: "morning",
                  categories: ["plastic", "paper"],
                  status: "scheduled",
                  address: "Home",
                },
              ],
              sorting: { scans: 3, corrected: 1, collectorChecks: 4, sortedRightPct: 75 },
              pickups: { completed: 6, missed: 1 },
              monthlyRank: { rank: 3, points: 120, of: 140 },
            },
          }
        : undefined,
    (url) =>
      url.endsWith("/api/rewards/me")
        ? {
            body: {
              balance: 75,
              level: { name: "Eco-Warrior" },
              streakDays: 6,
              impact: { kgDiverted: 40.2, co2eAvoidedKg: 60.3 },
            },
          }
        : undefined,
    (url) => (url.endsWith("/api/rewards/challenges") ? { body: { challenges: [] } } : undefined),
  );
  renderAt("/dashboard", <Route path="/dashboard" element={<Dashboard />} />);
  expect(await screen.findByText("Hi, Asha")).toBeInTheDocument();
  expect(screen.getByText("#3")).toBeInTheDocument();
  expect(screen.getByText(/of 140 households/)).toBeInTheDocument();
  expect(screen.getByText("40.2 kg")).toBeInTheDocument();
  expect(screen.getByText("Home · Plastic, Paper")).toBeInTheDocument();
  expect(screen.getByText(/sorted right 75% of the time \(4 checks\)/)).toBeInTheDocument();
  // Table view of the activity chart shows the real numbers.
  const card = screen.getByRole("heading", { name: "Your activity" }).closest("section")!;
  await userEvent.click(within(card).getByRole("tab", { name: "table" }));
  expect(within(card).getByRole("table")).toHaveTextContent("3");
});

it("collector dashboard shows today and the last 30 days", async () => {
  mockApi(me("collector"), (url) =>
    url.endsWith("/api/dashboard/collector")
      ? {
          body: {
            today: { routes: 1, stops: 14, done: 5, missed: 1, km: 22.4 },
            last30: {
              routes: 20,
              stopsCompleted: 250,
              stopsMissed: 12,
              completionRate: 95.4,
              kgCollected: 1800,
              km: 410,
              savedKm: 41,
              sortingChecks: 100,
              sortedRightPct: 88,
            },
            days: [{ date: "2026-12-15", done: 5, missed: 1 }],
          },
        }
      : undefined,
  );
  renderAt("/dashboard", <Route path="/dashboard" element={<Dashboard />} />);
  expect(await screen.findByText(/Today: 5 of 14 stops done, 1 missed · 22.4 km planned/)).toBeInTheDocument();
  expect(screen.getByText("95.4%")).toBeInTheDocument();
  expect(screen.getByText(/41 km saved vs the nearest-stop baseline/)).toBeInTheDocument();
  expect(screen.getByText(/88% were sorted right/)).toBeInTheDocument();
});

const kpis = (completed: number) => ({
  pickups: { completed, missed: 10, cancelled: 2, open: 30, completionRate: 90.9 },
  kgCollected: 1500,
  kgDiverted: 1200,
  diversionRate: 80,
  co2eAvoidedKg: 2100,
  byCategory: { plastic: 400, organic: 800, other: 300 },
  households: { total: 500, new: 12, active: 210, activeRate: 42 },
  scans: 300,
  hubVisits: 90,
  pointsEarned: 5000,
  redemptions: 14,
});

it("admin analytics: KPIs with change, alerts, period switch and CSV export", async () => {
  const fetchMock = mockApi(
    me("admin"),
    (url) => (url.endsWith("/api/areas") ? { body: { areas: [{ id: "a1", name: "Central" }] } } : undefined),
    (url) =>
      url.endsWith("/api/analytics/alerts")
        ? {
            body: {
              alerts: [
                {
                  id: "missed:Central",
                  severity: "high",
                  title: "Central: 25% of pickups missed in the last 7 days",
                  detail: "x",
                  recommendation: "Check route length.",
                  link: "/admin/analytics",
                },
              ],
            },
          }
        : undefined,
    (url) =>
      url.includes("/api/analytics/heatmap")
        ? { body: { cells: [{ lat: 1, lng: 2, count: 3 }], max: 3, total: 3 } }
        : undefined,
    (url) => (url.includes("/api/analytics/export/pickups.csv") ? { body: "id\r\n" } : undefined),
    (url) =>
      url.includes("/api/analytics/overview")
        ? {
            body: {
              range: { from: "2026-11-16", to: "2026-12-15" },
              kpis: kpis(100),
              previous: kpis(80),
              daily: [{ date: "2026-12-14", completed: 9, missed: 1, kg: 50 }],
              weekly: [{ week: "2026-12-07", scans: 20, hubVisits: 5, activeHouseholds: 30 }],
              areas: [
                {
                  id: "a1",
                  name: "Central",
                  completed: 100,
                  missed: 10,
                  completionRate: 90.9,
                  kg: 1500,
                  km: 300,
                  savedKm: 33,
                },
              ],
              routes: {
                routes: 40,
                distanceKm: 300,
                baselineKm: 333,
                savedKm: 33,
                savedPct: 9.9,
                fuelSavedL: 13.2,
                co2SavedKg: 35.4,
                avgStopsPerRoute: 12,
                avgLoadPct: 41,
                perDay: [],
                baseline: "Nearest-neighbour.",
              },
              scans: {
                total: 300,
                lowConfidencePct: 72,
                correctedPct: 8,
                threshold: 0.6,
                byModel: [{ modelVersion: "imagenet-fallback", total: 300, lowConfidencePct: 72 }],
              },
            },
          }
        : undefined,
  );
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:x"), revokeObjectURL: vi.fn() }));
  renderAt("/admin/analytics", <Route path="/admin/analytics" element={<AdminAnalytics />} />);
  expect(await screen.findByText("Central: 25% of pickups missed in the last 7 days")).toBeInTheDocument();
  expect(screen.getByText("Urgent")).toBeInTheDocument();
  const tile = (await screen.findByText("Pickups completed")).parentElement!;
  expect(tile).toHaveTextContent("100");
  expect(tile).toHaveTextContent("▲ 25% vs previous period");
  expect(screen.getByText("33 km")).toBeInTheDocument();
  expect(await screen.findByText("1 map cells")).toBeInTheDocument();
  expect(screen.getByText(/imagenet-fallback/).parentElement).toHaveTextContent("300 scans, 72% low-confidence");

  await userEvent.click(screen.getByRole("tab", { name: "Last 7 days" }));
  await waitFor(() => {
    const call = fetchMock.mock.calls
      .map(([u]) => String(u))
      .filter((u) => u.includes("/overview"))
      .pop()!;
    const p = new URLSearchParams(call.split("?")[1]);
    expect((Date.parse(p.get("to")!) - Date.parse(p.get("from")!)) / 86_400_000).toBe(6);
  });

  await userEvent.click(screen.getByRole("button", { name: /Pickups$/ }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes("/export/pickups.csv?from="))).toBe(true),
  );
  const exp = fetchMock.mock.calls.find(([u]) => String(u).includes("/export/"));
  expect((exp?.[1]?.headers as Record<string, string>).Authorization).toBe("Bearer t");
});
