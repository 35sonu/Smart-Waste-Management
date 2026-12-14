"""WasteWise route-optimizer service (Service 2).

Phase 2 skeleton: health endpoint. Phase 7 adds POST /optimize (capacitated VRP / 2-opt).
"""

from fastapi import FastAPI

app = FastAPI(title="WasteWise Route Optimizer", version="0.1.0")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "route-optimizer"}
