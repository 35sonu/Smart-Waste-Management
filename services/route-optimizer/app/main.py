"""WasteWise route-optimizer service (Service 2).

POST /optimize plans one day's collection routes for an area (capacitated VRP with time windows).
See app/solver.py for the model, assumptions and baseline.
"""

from __future__ import annotations

import time

from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field, model_validator

from app.security import require_service_token
from app.solver import Params, Point, Stop, Vehicle, solve

app = FastAPI(title="WasteWise Route Optimizer", version="0.2.0")

MAX_STOPS = 400
MAX_VEHICLES = 20


class PointIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class VehicleIn(BaseModel):
    id: str
    capacity_kg: float = Field(gt=0)
    depot: PointIn
    allowed_categories: list[str] = []
    shift_start_min: int = Field(450, ge=0, le=1440)
    shift_end_min: int = Field(1230, ge=0, le=1440)


class StopIn(BaseModel):
    id: str
    location: PointIn
    demand_kg: float = Field(ge=0)
    categories: list[str] = Field(min_length=1)
    window_start_min: int = Field(ge=0, le=1440)
    window_end_min: int = Field(ge=0, le=1440)

    @model_validator(mode="after")
    def window_order(self):
        if self.window_end_min < self.window_start_min:
            raise ValueError("window_end_min must be >= window_start_min")
        return self


class ParamsIn(BaseModel):
    avg_speed_kmh: float = Field(18, gt=0, le=120)
    service_min: float = Field(4, ge=0, le=60)
    road_factor: float = Field(1.3, ge=1, le=3)
    fuel_l_per_km: float = Field(0.4, gt=0, le=5)
    co2_kg_per_l: float = Field(2.68, gt=0, le=10)
    time_limit_s: float = Field(5, gt=0, le=30)


class OptimizeIn(BaseModel):
    vehicles: list[VehicleIn] = Field(max_length=MAX_VEHICLES)
    stops: list[StopIn] = Field(max_length=MAX_STOPS)
    params: ParamsIn = ParamsIn()


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "route-optimizer"}


@app.post("/optimize", dependencies=[Depends(require_service_token)])
def optimize(body: OptimizeIn) -> dict:
    started = time.perf_counter()
    result = solve(
        [
            Vehicle(
                id=v.id,
                capacity_kg=v.capacity_kg,
                depot=Point(v.depot.lat, v.depot.lng),
                allowed_categories=v.allowed_categories,
                shift_start_min=v.shift_start_min,
                shift_end_min=v.shift_end_min,
            )
            for v in body.vehicles
        ],
        [
            Stop(
                id=s.id,
                location=Point(s.location.lat, s.location.lng),
                demand_kg=s.demand_kg,
                categories=s.categories,
                window_start_min=s.window_start_min,
                window_end_min=s.window_end_min,
            )
            for s in body.stops
        ],
        Params(**body.params.model_dump()),
    )
    result["solve_ms"] = round((time.perf_counter() - started) * 1000)
    return result
