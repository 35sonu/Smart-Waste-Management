import type { Category } from "./waste";

export interface Hub {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  phone: string | null;
  hours: { day: number; open: string; close: string }[];
  materials: Category[];
  openNow: boolean;
  todaysHours: string | null;
  distanceKm: number | null;
  directionsUrl: string;
  isSeed: boolean;
}

export interface AdminHub extends Hub {
  active: boolean;
  area: { id: string; name: string } | null;
  visits30d: number;
}

export interface CheckInResponse {
  visit: { id: string; method: "geo" | "qr"; distanceM: number | null; hub: { id: string; name: string } };
  points: { awarded: number; balance: number; reason: string | null; levelUp: { to: string } | null };
}

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Browser location with accuracy; rejects with a readable message. */
export function currentPosition(): Promise<{ lat: number; lng: number; accuracyM: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This browser can't share its location."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
      () => reject(new Error("Location access was blocked. Allow it in your browser, or scan the hub's QR code.")),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  });
}
