import type { Db } from "../db/client.js";
import type { vehicles } from "../db/schema.js";
import type { OptimizeRequest } from "./optimizer.js";
import type { Slot, SlotRules } from "./scheduling.js";
import { getSetting } from "./settings.js";

/** Every slot is 3 hours long from its start hour. */
export const SLOT_LENGTH_MIN = 180;

export interface DueStop {
  id: string;
  slot: Slot;
  categories: string[];
  estWeightKg: number;
  lat: number;
  lng: number;
}

/** Cost and speed assumptions, from the settings table so admins can tune them. */
export async function optimizerParams(db: Db, timeLimitS = 5): Promise<OptimizeRequest["params"]> {
  return {
    avg_speed_kmh: await getSetting(db, "avg_speed_kmh", 18),
    service_min: await getSetting(db, "service_min_per_stop", 4),
    fuel_l_per_km: await getSetting(db, "fuel_l_per_km", 0.4),
    co2_kg_per_l: await getSetting(db, "co2_kg_per_l", 2.68),
    time_limit_s: timeLimitS,
  };
}

/** The optimizer request for one area-day: trucks with their depots and limits, stops with slot time windows. */
export function buildOptimizeRequest(
  fleet: (typeof vehicles.$inferSelect)[],
  due: DueStop[],
  rules: SlotRules,
  params: OptimizeRequest["params"],
): OptimizeRequest {
  return {
    vehicles: fleet.map((v) => ({ id: v.id, capacity_kg: v.capacityKg, depot: { lat: v.depotLat, lng: v.depotLng }, allowed_categories: v.allowedCategories })),
    stops: due.map((p) => ({
      id: p.id,
      location: { lat: p.lat, lng: p.lng },
      demand_kg: p.estWeightKg,
      categories: p.categories,
      window_start_min: rules.startHours[p.slot] * 60,
      window_end_min: rules.startHours[p.slot] * 60 + SLOT_LENGTH_MIN,
    })),
    params,
  };
}
