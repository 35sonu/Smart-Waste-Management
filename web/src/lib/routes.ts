import type { Slot } from "./pickups";
import type { Category } from "./waste";

export type RouteStatus = "planned" | "in_progress" | "completed" | "cancelled";
export type StopStatus = "pending" | "completed" | "missed";

export interface RouteStop {
  id: string;
  seq: number;
  etaMin: number | null;
  status: StopStatus;
  completedAt: string | null;
  pickup: {
    id: string;
    slot: Slot;
    categories: Category[];
    estWeightKg: number;
    actualWeightKg: number | null;
    notes: string | null;
    sortingVerified: boolean | null;
  };
  household: string;
  address: { line1: string; lat: number; lng: number };
}

export interface Route {
  id: string;
  date: string;
  status: RouteStatus;
  algorithm: string;
  distanceKm: number;
  durationMin: number;
  fuelL: number;
  co2Kg: number;
  baselineDistanceKm: number;
  savingsPct: number;
  geometry: [number, number][] | null;
  area: { id: string; name: string };
  vehicle: { id: string; code: string; capacityKg: number; allowedCategories: Category[] };
  collector: { id: string; name: string } | null;
  loadKg: number;
  progress: { done: number; total: number };
  stops: RouteStop[];
}

export interface Unrouted {
  id: string;
  slot: Slot;
  categories: Category[];
  estWeightKg: number;
  household: string;
  address: string;
  reason?: string | null;
}

export interface PlanResponse {
  routes: Route[];
  unrouted: Unrouted[];
  totals: {
    distance_km: number;
    baseline_distance_km: number;
    savings_pct: number;
    co2_kg: number;
    baseline_co2_kg: number;
    fuel_l: number;
  } | null;
  assumptions: { road_factor: number; avg_speed_kmh: number; service_min_per_stop: number; baseline: string } | null;
  solveMs: number | null;
  message: string | null;
}

/** Minutes after local midnight -> "09:05". */
export const clock = (min: number | null) =>
  min == null
    ? "–"
    : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(Math.round(min % 60)).padStart(2, "0")}`;

export const ROUTE_COLORS = ["#16a34a", "#2563eb", "#d97706", "#9333ea", "#dc2626", "#0891b2"];

export const ROUTE_STATUS_LABEL: Record<RouteStatus, string> = {
  planned: "Planned",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const directionsTo = (lat: number, lng: number) =>
  `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
