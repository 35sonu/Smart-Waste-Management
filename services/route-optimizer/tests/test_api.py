from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
body = {
    "vehicles": [{"id": "t1", "capacity_kg": 1000, "depot": {"lat": 28.64, "lng": 77.231}}],
    "stops": [
        {
            "id": "a",
            "location": {"lat": 28.63, "lng": 77.22},
            "demand_kg": 5,
            "categories": ["paper"],
            "window_start_min": 480,
            "window_end_min": 660,
        },
        {
            "id": "b",
            "location": {"lat": 28.62, "lng": 77.21},
            "demand_kg": 8,
            "categories": ["organic"],
            "window_start_min": 480,
            "window_end_min": 660,
        },
    ],
    "params": {"time_limit_s": 1},
}


def test_optimize_returns_routes_metrics_and_assumptions():
    res = client.post("/optimize", json=body)
    assert res.status_code == 200
    d = res.json()
    assert d["algorithm"] == "ortools-cvrptw-gls"
    assert [s["id"] for s in d["routes"][0]["stops"]] in (["a", "b"], ["b", "a"])
    assert d["routes"][0]["geometry"][0] == [28.64, 77.231]
    assert d["assumptions"]["road_factor"] == 1.3
    assert "solve_ms" in d


def test_rejects_bad_input():
    bad = {**body, "stops": [{**body["stops"][0], "window_start_min": 700, "window_end_min": 600}]}
    assert client.post("/optimize", json=bad).status_code == 422
    assert client.post("/optimize", json={**body, "params": {"time_limit_s": 999}}).status_code == 422


def test_service_token_required_when_set(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    monkeypatch.setenv("SERVICE_TOKEN", "s3cret-token-for-tests")
    c = TestClient(app)
    assert c.post("/optimize", json={}).status_code == 401
    assert c.get("/health").status_code == 200
