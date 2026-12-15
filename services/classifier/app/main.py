"""WasteWise classifier service (Service 1): MobileNetV2 waste classification."""

from __future__ import annotations

import logging
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, File, HTTPException, UploadFile

from .categories import CATEGORIES, GROUP_OF
from .model import Predictor, load_predictor
from .preprocess import InvalidImage, load_image, to_model_input
from .security import require_service_token

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))

MAX_UPLOAD_BYTES = int(float(os.environ.get("MAX_UPLOAD_MB", "5")) * 1024 * 1024)


def create_app(predictor: Predictor | None = None) -> FastAPI:
    state: dict[str, Predictor] = {}

    def get_predictor() -> Predictor:
        if "p" not in state:
            state["p"] = predictor or load_predictor(
                Path(os.environ.get("MODEL_DIR", "models")),
                Path(os.environ.get("FALLBACK_DIR", "fallback")),
            )
        return state["p"]

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        # Load the model at boot so the first request is not slow and a broken model fails fast.
        get_predictor()
        yield

    app = FastAPI(title="WasteWise Classifier", version="1.0.0", lifespan=lifespan)

    @app.get("/health")
    def health() -> dict:
        p = state.get("p")
        return {
            "status": "ok",
            "service": "classifier",
            "model_loaded": p is not None,
            "model_version": getattr(p, "model_version", None),
        }

    @app.get("/model-info", dependencies=[Depends(require_service_token)])
    def model_info() -> dict:
        p = get_predictor()
        metrics = getattr(p, "metrics", {}) or {}
        return {
            "model_version": p.model_version,
            "fallback": p.model_version == "imagenet-fallback",
            "classes": CATEGORIES,
            "groups": GROUP_OF,
            "input_size": [p.input_size, p.input_size, 3],
            "val_accuracy": p.val_accuracy,
            # Held-out test accuracy of the served (TFLite) model; null for the fallback.
            "test_accuracy": metrics.get("test_accuracy"),
            "per_class": metrics.get("per_class"),
            "dataset": metrics.get("dataset"),
            "trained_at": metrics.get("trained_at"),
        }

    @app.post("/predict", dependencies=[Depends(require_service_token)])
    async def predict(file: Annotated[UploadFile, File()]) -> dict:
        started = time.perf_counter()
        data = await file.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, f"Image is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB")
        if not data:
            raise HTTPException(422, "Empty file")
        try:
            img = load_image(data)
        except InvalidImage as exc:
            raise HTTPException(422, str(exc)) from exc
        p = get_predictor()
        result = p.predict(to_model_input(img, p.input_size))
        return {
            "category": result.category,
            "group": GROUP_OF[result.category],
            "confidence": round(result.confidence, 4),
            "scores": {c: round(v, 4) for c, v in result.scores.items()},
            "coverage": round(result.coverage, 4),
            "model_version": p.model_version,
            "latency_ms": round((time.perf_counter() - started) * 1000, 1),
        }

    return app


app = create_app()
