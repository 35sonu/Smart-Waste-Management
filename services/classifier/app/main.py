"""WasteWise classifier service (Service 1).

Phase 2 skeleton: health and model-info endpoints. Phase 4 adds the MobileNetV2 model and POST /predict.
"""

from fastapi import FastAPI

CATEGORIES = ["plastic", "paper", "glass", "metal", "organic", "other"]

app = FastAPI(title="WasteWise Classifier", version="0.1.0")


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "classifier", "model_loaded": False}


@app.get("/model-info")
def model_info() -> dict:
    return {"model_version": None, "classes": CATEGORIES, "input_size": [224, 224, 3], "val_accuracy": None}
