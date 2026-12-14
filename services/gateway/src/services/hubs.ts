import { sql } from "drizzle-orm";
import type { Db } from "../db/client.js";

export interface NearbyHub {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  phone: string | null;
  distanceKm: number;
  directionsUrl: string;
}

/** Great-circle distance in km (haversine), computed in SQL so it scales with the number of hubs. */
export const haversineSql = (lat: number, lng: number) => sql`
  6371 * 2 * asin(sqrt(
    power(sin(radians(h.lat - ${lat}) / 2), 2) +
    cos(radians(${lat})) * cos(radians(h.lat)) * power(sin(radians(h.lng - ${lng}) / 2), 2)
  ))`;

export const directionsUrl = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

/** Nearest active hubs that accept a category. */
export async function nearestHubs(db: Db, opts: { lat: number; lng: number; category: string; limit?: number }): Promise<NearbyHub[]> {
  const { rows } = await db.execute<{
    id: string;
    name: string;
    address: string;
    lat: number;
    lng: number;
    phone: string | null;
    distance_km: number;
  }>(sql`
    select h.id, h.name, h.address, h.lat, h.lng, h.phone, ${haversineSql(opts.lat, opts.lng)} as distance_km
    from hubs h
    where h.active and exists (select 1 from hub_materials m where m.hub_id = h.id and m.category = ${opts.category})
    order by distance_km
    limit ${opts.limit ?? 1}`);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    address: r.address,
    lat: r.lat,
    lng: r.lng,
    phone: r.phone,
    distanceKm: Math.round(Number(r.distance_km) * 10) / 10,
    directionsUrl: directionsUrl(r.lat, r.lng),
  }));
}
