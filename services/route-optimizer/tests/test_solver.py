import random

from app.solver import Params, Point, Stop, Vehicle, haversine_km, nearest_neighbour_order, route_km, solve

FAST = Params(time_limit_s=1)
DEPOT = Point(28.64, 77.231)
MORNING, AFTERNOON = (480, 660), (780, 960)


def stop(i, lat, lng, kg=5, cats=("plastic",), window=MORNING):
    return Stop(f"s{i}", Point(lat, lng), kg, list(cats), *window)


def random_stops(n, seed=1, window=MORNING):
    rng = random.Random(seed)
    return [
        stop(i, 28.60 + rng.random() * 0.06, 77.19 + rng.random() * 0.06, window=window) for i in range(n)
    ]


def test_haversine_known_distance():
    # Connaught Place to India Gate is about 2.3 km as the crow flies.
    assert 2.0 < haversine_km(Point(28.6315, 77.2167), Point(28.6129, 77.2295)) < 2.6


def test_every_stop_is_routed_once_and_inside_its_window():
    stops = random_stops(25) + random_stops(15, seed=2, window=AFTERNOON)
    for i, s in enumerate(stops):
        s.id = f"s{i}"
    res = solve([Vehicle("t1", 1500, DEPOT), Vehicle("t2", 1500, DEPOT)], stops, FAST)
    seen = [st["id"] for r in res["routes"] for st in r["stops"]]
    assert sorted(seen) == sorted(s.id for s in stops)
    assert res["unassigned"] == []
    by_id = {s.id: s for s in stops}
    for r in res["routes"]:
        for st in r["stops"]:
            s = by_id[st["id"]]
            assert s.window_start_min <= st["eta_min"] <= s.window_end_min


def test_beats_or_matches_nearest_neighbour_baseline():
    res = solve([Vehicle("t1", 1500, DEPOT)], random_stops(30, seed=7), FAST)
    r = res["routes"][0]
    assert r["distance_km"] <= r["baseline_distance_km"] + 1e-6
    assert res["totals"]["savings_pct"] >= 0
    assert r["fuel_l"] == round(r["distance_km"] * 0.4, 2)


def test_respects_truck_capacity():
    stops = random_stops(10)
    for s in stops:
        s.demand_kg = 250  # 10 x 250 = 2500 kg, fits in 1000 + 2000 kg trucks
    res = solve([Vehicle("small", 1000, DEPOT), Vehicle("big", 2000, DEPOT)], stops, FAST)
    for r in res["routes"]:
        cap = 1000 if r["vehicle_id"] == "small" else 2000
        assert r["load_kg"] <= cap
    assert res["unassigned"] == []


def test_recycling_truck_never_takes_organic():
    stops = [stop(0, 28.63, 77.22, cats=["organic"]), stop(1, 28.62, 77.21, cats=["plastic", "paper"])]
    recycler = Vehicle("rec", 1000, DEPOT, allowed_categories=["plastic", "paper", "glass", "metal"])
    res = solve([recycler], stops, FAST)
    assert res["unassigned"] == [{"id": "s0", "reason": "no_compatible_vehicle"}]
    res2 = solve([recycler, Vehicle("mixed", 1000, DEPOT)], stops, FAST)
    where = {st["id"]: r["vehicle_id"] for r in res2["routes"] for st in r["stops"]}
    assert where["s0"] == "mixed"


def test_reports_stops_that_cannot_fit_in_time():
    # 60 stops at 4 min service each can't all be reached in a 1-hour window by one truck.
    stops = random_stops(60, window=(480, 540))
    res = solve([Vehicle("t1", 5000, DEPOT)], stops, FAST)
    assert res["unassigned"], "some stops must be reported as unassigned"
    assert all(u["reason"] == "capacity_or_time" for u in res["unassigned"])
    assert res["totals"]["stops"] + len(res["unassigned"]) == 60


def test_no_vehicles_or_no_stops():
    assert solve([], random_stops(3), FAST)["unassigned"][0]["reason"] == "no_vehicles"
    res = solve([Vehicle("t1", 1000, DEPOT)], [], FAST)
    assert res["routes"] == [] and res["totals"]["savings_pct"] == 0.0


def test_baseline_order_goes_slot_by_slot():
    s_far_morning = stop(0, 28.70, 77.30, window=MORNING)
    s_near_afternoon = stop(1, 28.641, 77.232, window=AFTERNOON)
    order = nearest_neighbour_order(DEPOT, [s_near_afternoon, s_far_morning], FAST)
    assert [s.id for s in order] == ["s0", "s1"]
    assert route_km(DEPOT, [], FAST) == 0
