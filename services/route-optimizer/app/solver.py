"""Capacitated vehicle routing with time windows (CVRPTW) for waste-collection trucks.

Model
-----
- Nodes: one depot per vehicle (start and end) plus one node per pickup stop.
- Distance: great-circle (haversine) distance x ROAD_FACTOR, because the service has no road network.
  1.3 is a common detour factor for dense city grids; it is a parameter, not a measured value.
- Time: travel minutes at an average urban truck speed, plus a fixed service time per stop.
  Each stop must be *reached* inside its booked slot window; trucks work within a shift window.
- Capacity: estimated kg per stop against the truck's capacity.
- Compatibility: a recycling-only truck may only take stops whose categories it accepts.
- A stop may be dropped (with a large penalty) only when no feasible route exists; it is then reported.

Solver: Google OR-Tools routing (cheapest-arc first solution, then guided local search for a time budget).

Baseline (for the savings figure): the *same stops on the same truck*, visited slot by slot in
nearest-neighbour order from wherever the truck currently is, i.e. what a sensible driver with a list
would do. Savings therefore measure only better sequencing, a deliberately conservative comparison.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

DROP_PENALTY = (
    10_000_000  # metres-equivalent; far above any real route, so stops are dropped only if infeasible
)


@dataclass
class Point:
    lat: float
    lng: float


@dataclass
class Vehicle:
    id: str
    capacity_kg: float
    depot: Point
    allowed_categories: list[str] = field(default_factory=list)  # empty = mixed truck, takes everything
    shift_start_min: int = 7 * 60 + 30
    shift_end_min: int = 20 * 60 + 30

    def accepts(self, categories: list[str]) -> bool:
        return not self.allowed_categories or set(categories) <= set(self.allowed_categories)


@dataclass
class Stop:
    id: str
    location: Point
    demand_kg: float
    categories: list[str]
    window_start_min: int
    window_end_min: int


@dataclass
class Params:
    avg_speed_kmh: float = 18.0
    service_min: float = 4.0
    road_factor: float = 1.3
    fuel_l_per_km: float = 0.4
    co2_kg_per_l: float = 2.68
    time_limit_s: float = 5.0
    vehicle_fixed_cost_km: float = 5.0  # nudges the solver to use fewer trucks when that's feasible


def haversine_km(a: Point, b: Point) -> float:
    r = 6371.0
    p1, p2 = math.radians(a.lat), math.radians(b.lat)
    dp, dl = p2 - p1, math.radians(b.lng - a.lng)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def road_km(a: Point, b: Point, params: Params) -> float:
    return haversine_km(a, b) * params.road_factor


def travel_min(km: float, params: Params) -> float:
    return km / params.avg_speed_kmh * 60


def _round(x: float, n: int = 2) -> float:
    return round(x, n)


def route_km(depot: Point, points: list[Point], params: Params) -> float:
    path = [depot, *points, depot]
    return sum(road_km(path[i], path[i + 1], params) for i in range(len(path) - 1))


def nearest_neighbour_order(depot: Point, stops: list[Stop], params: Params) -> list[Stop]:
    """Baseline order: slot by slot (earliest window first), nearest unvisited stop next."""
    order: list[Stop] = []
    here = depot
    for start in sorted({s.window_start_min for s in stops}):
        group = [s for s in stops if s.window_start_min == start]
        while group:
            nxt = min(group, key=lambda s: road_km(here, s.location, params))
            group.remove(nxt)
            order.append(nxt)
            here = nxt.location
    return order


def solve(vehicles: list[Vehicle], stops: list[Stop], params: Params) -> dict:
    if not vehicles:
        return _result([], [{"id": s.id, "reason": "no_vehicles"} for s in stops], params)

    # Stops no truck can take are reported up front instead of being handed to the solver.
    unassigned: list[dict] = []
    routable: list[Stop] = []
    for s in stops:
        if not any(v.accepts(s.categories) for v in vehicles):
            unassigned.append({"id": s.id, "reason": "no_compatible_vehicle"})
        elif not any(s.demand_kg <= v.capacity_kg for v in vehicles):
            unassigned.append({"id": s.id, "reason": "too_heavy"})
        else:
            routable.append(s)
    if not routable:
        return _result([], unassigned, params)

    n_v = len(vehicles)
    # Node layout: [depot of v0, ..., depot of v(n-1), stop0, stop1, ...]
    locations = [v.depot for v in vehicles] + [s.location for s in routable]
    n = len(locations)
    dist_m = [[int(road_km(locations[i], locations[j], params) * 1000) for j in range(n)] for i in range(n)]
    service = [0] * n_v + [params.service_min] * len(routable)
    time_min = [
        [int(math.ceil(travel_min(dist_m[i][j] / 1000, params) + service[i])) for j in range(n)]
        for i in range(n)
    ]

    manager = pywrapcp.RoutingIndexManager(n, n_v, list(range(n_v)), list(range(n_v)))
    routing = pywrapcp.RoutingModel(manager)

    def dist_cb(i, j):
        return dist_m[manager.IndexToNode(i)][manager.IndexToNode(j)]

    def time_cb(i, j):
        return time_min[manager.IndexToNode(i)][manager.IndexToNode(j)]

    def demand_cb(i):
        node = manager.IndexToNode(i)
        return 0 if node < n_v else int(math.ceil(routable[node - n_v].demand_kg))

    dist_idx = routing.RegisterTransitCallback(dist_cb)
    routing.SetArcCostEvaluatorOfAllVehicles(dist_idx)
    routing.SetFixedCostOfAllVehicles(int(params.vehicle_fixed_cost_km * 1000))

    demand_idx = routing.RegisterUnaryTransitCallback(demand_cb)
    routing.AddDimensionWithVehicleCapacity(
        demand_idx, 0, [int(v.capacity_kg) for v in vehicles], True, "Load"
    )

    time_idx = routing.RegisterTransitCallback(time_cb)
    horizon = 24 * 60
    routing.AddDimension(time_idx, 180, horizon, False, "Time")  # up to 3 h waiting allowed
    time_dim = routing.GetDimensionOrDie("Time")
    for k, s in enumerate(routable):
        idx = manager.NodeToIndex(n_v + k)
        time_dim.CumulVar(idx).SetRange(s.window_start_min, s.window_end_min)
        allowed = [
            vi for vi, v in enumerate(vehicles) if v.accepts(s.categories) and s.demand_kg <= v.capacity_kg
        ]
        # Restrict which trucks may serve the stop; -1 keeps "unperformed" possible for the disjunction.
        # (SetAllowedVehiclesForIndex has a broken Python binding in OR-Tools 9.15.)
        routing.VehicleVar(idx).SetValues([-1, *allowed])
        routing.AddDisjunction([idx], DROP_PENALTY)
    for vi, v in enumerate(vehicles):
        time_dim.CumulVar(routing.Start(vi)).SetRange(v.shift_start_min, v.shift_end_min)
        time_dim.CumulVar(routing.End(vi)).SetRange(v.shift_start_min, v.shift_end_min)
        # Prefer leaving the depot late and returning early (less idle time on the clock).
        routing.AddVariableMinimizedByFinalizer(time_dim.CumulVar(routing.Start(vi)))
        routing.AddVariableMinimizedByFinalizer(time_dim.CumulVar(routing.End(vi)))

    search = pywrapcp.DefaultRoutingSearchParameters()
    search.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    search.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    search.time_limit.FromMilliseconds(int(params.time_limit_s * 1000))
    solution = routing.SolveWithParameters(search)
    if solution is None:
        unassigned += [{"id": s.id, "reason": "no_feasible_route"} for s in routable]
        return _result([], unassigned, params)

    routes = []
    for vi, v in enumerate(vehicles):
        idx = routing.Start(vi)
        seq: list[tuple[Stop, int]] = []
        while not routing.IsEnd(idx):
            node = manager.IndexToNode(idx)
            if node >= n_v:
                seq.append((routable[node - n_v], solution.Min(time_dim.CumulVar(idx))))
            idx = solution.Value(routing.NextVar(idx))
        if not seq:
            continue
        start_min = solution.Min(time_dim.CumulVar(routing.Start(vi)))
        end_min = solution.Min(time_dim.CumulVar(routing.End(vi)))
        stops_v = [s for s, _ in seq]
        km = route_km(v.depot, [s.location for s in stops_v], params)
        base_km = route_km(
            v.depot, [s.location for s in nearest_neighbour_order(v.depot, stops_v, params)], params
        )
        geometry = [[v.depot.lat, v.depot.lng], *[[s.location.lat, s.location.lng] for s in stops_v]]
        geometry.append([v.depot.lat, v.depot.lng])
        routes.append(
            {
                "vehicle_id": v.id,
                "stops": [{"id": s.id, "seq": i + 1, "eta_min": eta} for i, (s, eta) in enumerate(seq)],
                "start_min": start_min,
                "end_min": end_min,
                "distance_km": _round(km),
                "duration_min": end_min - start_min,
                "load_kg": _round(sum(s.demand_kg for s in stops_v), 1),
                "baseline_distance_km": _round(base_km),
                "geometry": geometry,
            }
        )

    visited = {st["id"] for r in routes for st in r["stops"]}
    unassigned += [{"id": s.id, "reason": "capacity_or_time"} for s in routable if s.id not in visited]
    return _result(routes, unassigned, params)


def _result(routes: list[dict], unassigned: list[dict], params: Params) -> dict:
    for r in routes:
        r["fuel_l"] = _round(r["distance_km"] * params.fuel_l_per_km)
        r["co2_kg"] = _round(r["fuel_l"] * params.co2_kg_per_l)
        r["baseline_fuel_l"] = _round(r["baseline_distance_km"] * params.fuel_l_per_km)
        base = r["baseline_distance_km"]
        r["savings_pct"] = _round((base - r["distance_km"]) / base * 100, 1) if base > 0 else 0.0
    km = sum(r["distance_km"] for r in routes)
    base_km = sum(r["baseline_distance_km"] for r in routes)
    return {
        "algorithm": "ortools-cvrptw-gls",
        "routes": routes,
        "unassigned": unassigned,
        "totals": {
            "stops": sum(len(r["stops"]) for r in routes),
            "vehicles_used": len(routes),
            "distance_km": _round(km),
            "fuel_l": _round(km * params.fuel_l_per_km),
            "co2_kg": _round(km * params.fuel_l_per_km * params.co2_kg_per_l),
            "baseline_distance_km": _round(base_km),
            "baseline_co2_kg": _round(base_km * params.fuel_l_per_km * params.co2_kg_per_l),
            "savings_pct": _round((base_km - km) / base_km * 100, 1) if base_km > 0 else 0.0,
        },
        "assumptions": {
            "road_factor": params.road_factor,
            "avg_speed_kmh": params.avg_speed_kmh,
            "service_min_per_stop": params.service_min,
            "fuel_l_per_km": params.fuel_l_per_km,
            "co2_kg_per_l": params.co2_kg_per_l,
            "baseline": "same stops per truck, slot by slot in nearest-neighbour order",
        },
    }
