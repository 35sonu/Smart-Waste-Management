import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route as RRoute } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { demoUser, mockApi, renderAt } from "../test-utils";
import AdminRoutes from "./AdminRoutes";
import CollectorRoute from "./CollectorRoute";

vi.mock("../components/routes/RouteMap", () => ({ default: () => <div>route map</div> }));

const stop = (id: string, seq: number, status = "pending") => ({
  id,
  seq,
  etaMin: 485 + seq * 7,
  status,
  completedAt: null,
  pickup: {
    id: `p${seq}`,
    slot: "morning",
    categories: ["plastic"],
    estWeightKg: 4,
    actualWeightKg: null,
    notes: seq === 1 ? "Gate 2" : null,
    sortingVerified: null,
  },
  household: `House ${seq}`,
  address: { line1: `${seq}, Janpath`, lat: 28.63, lng: 77.22 },
});
const route = (over: object = {}) => ({
  id: "r1",
  date: "2026-12-17",
  status: "planned",
  algorithm: "ortools-cvrptw-gls",
  distanceKm: 36.6,
  durationMin: 410,
  fuelL: 14.64,
  co2Kg: 39.24,
  baselineDistanceKm: 40.36,
  savingsPct: 9.3,
  geometry: [[28.64, 77.23]],
  area: { id: "c", name: "Central" },
  vehicle: { id: "v1", code: "DL-CEN-M1", capacityKg: 1500, allowedCategories: [] },
  collector: { id: "col1", name: "Demo Collector" },
  loadKg: 8,
  progress: { done: 0, total: 2 },
  stops: [stop("s1", 1), stop("s2", 2)],
  ...over,
});

beforeEach(() => localStorage.setItem("ww_token", "t"));

it("admin plans a day and sees totals against the baseline, routes and unrouted pickups", async () => {
  const fetchMock = mockApi(
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser("admin") } } : undefined),
    (url) =>
      url.endsWith("/api/areas") ? { body: { areas: [{ id: "c", name: "Central", city: "New Delhi" }] } } : undefined,
    (url) =>
      url.includes("/api/routes/collectors")
        ? { body: { collectors: [{ id: "col1", name: "Demo Collector" }] } }
        : undefined,
    (url, init) =>
      url.endsWith("/api/routes/plan") && init?.method === "POST"
        ? {
            body: {
              routes: [route()],
              unrouted: [
                {
                  id: "p9",
                  slot: "evening",
                  categories: ["organic"],
                  estWeightKg: 3,
                  household: "Late House",
                  address: "9, Rajpath",
                  reason: "No truck in this area accepts these waste types",
                },
              ],
              totals: {
                distance_km: 36.6,
                baseline_distance_km: 40.36,
                savings_pct: 9.3,
                co2_kg: 39.24,
                baseline_co2_kg: 43.27,
                fuel_l: 14.64,
              },
              assumptions: null,
              solveMs: 5000,
              message: null,
            },
          }
        : undefined,
    (url) => (url.includes("/api/routes?date=") ? { body: { routes: [], unrouted: [] } } : undefined),
  );
  renderAt("/admin/routes", <RRoute path="/admin/routes" element={<AdminRoutes />} />);
  expect(await screen.findByText("No routes planned for this day yet.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Plan routes" }));
  expect(await screen.findByText("36.6 km")).toBeInTheDocument();
  expect(screen.getByText("9.3%")).toBeInTheDocument();
  expect(screen.getByText(/DL-CEN-M1/)).toBeInTheDocument();
  expect(screen.getByText(/No truck in this area accepts these waste types/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Show stops" }));
  expect(screen.getByRole("cell", { name: "08:12" })).toBeInTheDocument();
  const post = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/api/routes/plan"));
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ areaId: "c" });
});

it("collector starts the route and records a collected stop with weight and sorting check", async () => {
  let current = route();
  const fetchMock = mockApi(
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser("collector") } } : undefined),
    (url) => (url.includes("/api/routes/mine") ? { body: { routes: [current] } } : undefined),
    (url) => {
      if (!url.endsWith("/api/routes/r1/start")) return undefined;
      current = route({ status: "in_progress" });
      return { body: { route: current } };
    },
    (url) => {
      if (!url.endsWith("/api/routes/r1/stops/s1")) return undefined;
      current = route({
        status: "in_progress",
        progress: { done: 1, total: 2 },
        stops: [stop("s1", 1, "completed"), stop("s2", 2)],
      });
      return { body: { route: current, awards: [{ points: 20 }] } };
    },
  );
  renderAt("/collector", <RRoute path="/collector" element={<CollectorRoute />} />);
  expect(await screen.findByText("House 1")).toBeInTheDocument();
  expect(screen.getByText(/“Gate 2”/)).toBeInTheDocument();
  expect(screen.getAllByRole("link")[0]).toHaveAttribute("href", expect.stringContaining("google.com/maps/dir"));
  await userEvent.click(screen.getByRole("button", { name: /Start route/ }));
  expect(await screen.findByText("Next stop")).toBeInTheDocument();

  const first = screen.getByText("House 1").closest("li")!;
  const weight = within(first).getByLabelText("Weight (kg)");
  await userEvent.clear(weight);
  await userEvent.type(weight, "3.5");
  await userEvent.click(within(first).getByRole("button", { name: /Collected/ }));
  await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/stops/s1"))).toBe(true));
  const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/stops/s1"));
  expect(JSON.parse(String(call?.[1]?.body))).toEqual({
    outcome: "completed",
    actualWeightKg: 3.5,
    sortingVerified: true,
  });
  expect(await screen.findByText("1/2 stops done", { exact: false })).toBeInTheDocument();
});

it("tells a collector when nothing is assigned", async () => {
  mockApi(
    (url) => (url.endsWith("/api/auth/me") ? { body: { user: demoUser("collector") } } : undefined),
    (url) => (url.includes("/api/routes/mine") ? { body: { routes: [] } } : undefined),
  );
  renderAt("/collector", <RRoute path="/collector" element={<CollectorRoute />} />);
  expect(await screen.findByText("No route is assigned to you on this day.")).toBeInTheDocument();
});
