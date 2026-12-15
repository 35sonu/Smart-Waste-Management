import { HttpError, fetchWithRetry } from "../lib/http.js";

export interface OptimizeRequest {
  vehicles: { id: string; capacity_kg: number; depot: { lat: number; lng: number }; allowed_categories: string[] }[];
  stops: {
    id: string;
    location: { lat: number; lng: number };
    demand_kg: number;
    categories: string[];
    window_start_min: number;
    window_end_min: number;
  }[];
  params: { avg_speed_kmh: number; service_min: number; fuel_l_per_km: number; co2_kg_per_l: number; time_limit_s: number };
}

export interface OptimizedRoute {
  vehicle_id: string;
  stops: { id: string; seq: number; eta_min: number }[];
  start_min: number;
  end_min: number;
  distance_km: number;
  duration_min: number;
  load_kg: number;
  fuel_l: number;
  co2_kg: number;
  baseline_distance_km: number;
  baseline_fuel_l: number;
  savings_pct: number;
  geometry: [number, number][];
}

export interface OptimizeResponse {
  algorithm: string;
  routes: OptimizedRoute[];
  unassigned: { id: string; reason: string }[];
  totals: Record<string, number>;
  assumptions: Record<string, unknown>;
  solve_ms: number;
}

export interface RouteOptimizer {
  optimize(req: OptimizeRequest): Promise<OptimizeResponse>;
}

/** Service 2 over HTTP. Optimising is a pure function of the input, so retrying is safe. */
export class HttpRouteOptimizer implements RouteOptimizer {
  constructor(
    private baseUrl: string,
    private timeoutMs: number,
    private token?: string,
  ) {}

  private get auth(): Record<string, string> {
    return this.token ? { "X-Service-Token": this.token } : {};
  }

  async optimize(req: OptimizeRequest): Promise<OptimizeResponse> {
    let res: Response;
    try {
      res = await fetchWithRetry(`${this.baseUrl}/optimize`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...this.auth },
        body: JSON.stringify(req),
        timeoutMs: this.timeoutMs,
        retries: 1,
      });
    } catch {
      throw new HttpError(503, "The route planner is unavailable right now. Please try again shortly.", "optimizer_unavailable");
    }
    if (!res.ok) throw new HttpError(503, "The route planner couldn't plan this day. Please try again.", "optimizer_failed");
    return (await res.json()) as OptimizeResponse;
  }
}
