import type { Page } from "@playwright/test";

export const API_URL = (process.env.E2E_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
export const DEMO_PASSWORD = process.env.E2E_DEMO_PASSWORD ?? "";
export const TZ = "Asia/Kolkata";

/** Near Connaught Place: inside the Central collection area. */
export const CENTRAL = { lat: 28.6328, lng: 77.2197 };

export interface Session {
  token: string;
  user: { id: string; name: string; email: string; role: string; referralCode: string };
}

export async function api<T = unknown>(path: string, opts: { token?: string; method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${opts.method ?? "GET"} ${path} -> ${res.status} ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

export const signIn = (email: string, password = DEMO_PASSWORD) => api<Session>("/api/auth/login", { body: { email, password } });
export const asAdmin = () => signIn("admin@wastewise.demo");
export const asCollector = () => signIn("collector@wastewise.demo");

let counter = 0;
export const uniqueEmail = (tag: string) => `e2e-${tag}-${Date.now().toString(36)}-${counter++}@e2e.wastewise.test`;
export const E2E_PASSWORD = "E2e-test-pass-2026";

/** A brand-new household with a home address in Central, so tests never share state. */
export async function newHousehold(tag: string, name = "Riya Kapoor") {
  const s = await api<Session>("/api/auth/register", { body: { name, email: uniqueEmail(tag), password: E2E_PASSWORD } });
  const { address } = await api<{ address: { id: string; area: { id: string } } }>("/api/addresses", {
    token: s.token,
    body: { label: "Home", line1: "12 Barakhamba Road, Connaught Place", ...CENTRAL, isDefault: true },
  });
  return { ...s, addressId: address.id, areaId: address.area.id };
}

/** Opens the app already signed in with this token (the web app keeps it in localStorage). */
export async function useSession(page: Page, token: string) {
  await page.addInitScript((t) => window.localStorage.setItem("ww_token", t), token);
}

/** Today's date in Delhi, and days after it. */
export function delhiDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** A hub open all week, so hub tests don't depend on the time of day (closed only 23:59-00:00). */
export async function alwaysOpenHub(adminToken: string, name: string) {
  const { hub } = await api<{ hub: { id: string } }>("/api/hubs", {
    token: adminToken,
    body: {
      name,
      address: "E2E test hub, Janpath, New Delhi",
      lat: 28.6239,
      lng: 77.2186,
      materials: ["plastic", "paper"],
      hours: Array.from({ length: 7 }, (_, day) => ({ day, open: "00:00", close: "23:59" })),
    },
  });
  const { url } = await api<{ url: string }>(`/api/hubs/${hub.id}/qr`, { token: adminToken });
  return {
    id: hub.id,
    qrPath: new URL(url).pathname + new URL(url).search,
    /** Takes the test hub off the public map. */
    hide: () => api(`/api/hubs/${hub.id}`, { token: adminToken, method: "PATCH", body: { active: false } }),
  };
}
