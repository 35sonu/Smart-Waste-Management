"""Model loading and inference.

Two implementations share one interface:
- TrainedModel: our MobileNetV2 fine-tuned on waste photos (train/train.py), 6 softmax outputs.
- ImageNetFallback: stock ImageNet MobileNetV2; its 1000 class probabilities are pooled into the 6
  categories. Reported honestly as model_version "imagenet-fallback".
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import numpy as np

from .categories import CATEGORIES, IMAGENET_LABELS_BY_CATEGORY

log = logging.getLogger("classifier")


@dataclass
class Prediction:
    category: str
    confidence: float
    scores: dict[str, float]
    # Share of the model's probability that fell on labels we could map (1.0 for the trained model).
    coverage: float


class Predictor(Protocol):
    model_version: str
    val_accuracy: float | None
    input_size: int

    def predict(self, x: np.ndarray) -> Prediction: ...


def _interpreter(path: Path):
    from ai_edge_litert.interpreter import Interpreter  # imported lazily so tests run without it

    interp = Interpreter(model_path=str(path), num_threads=2)
    interp.allocate_tensors()
    return interp


def _run(interp, x: np.ndarray) -> np.ndarray:
    inp = interp.get_input_details()[0]
    out = interp.get_output_details()[0]
    interp.set_tensor(inp["index"], x.astype(inp["dtype"]))
    interp.invoke()
    return np.asarray(interp.get_tensor(out["index"])[0], dtype=np.float64)


def _softmax_if_needed(v: np.ndarray) -> np.ndarray:
    if v.min() >= 0 and abs(v.sum() - 1.0) < 1e-3:
        return v
    e = np.exp(v - v.max())
    return e / e.sum()


class TrainedModel:
    def __init__(self, model_dir: Path):
        self.interp = _interpreter(model_dir / "model.tflite")
        self.classes: list[str] = json.loads((model_dir / "classes.json").read_text())
        if sorted(self.classes) != sorted(CATEGORIES):
            raise ValueError(f"classes.json must list exactly {CATEGORIES}, got {self.classes}")
        metrics_path = model_dir / "metrics.json"
        metrics = json.loads(metrics_path.read_text()) if metrics_path.exists() else {}
        self.model_version: str = metrics.get("model_version", "waste-mobilenetv2")
        self.val_accuracy: float | None = metrics.get("val_accuracy")
        self.metrics = metrics
        self.input_size = int(self.interp.get_input_details()[0]["shape"][1])

    def predict(self, x: np.ndarray) -> Prediction:
        probs = _softmax_if_needed(_run(self.interp, x))
        scores = {c: 0.0 for c in CATEGORIES}
        for cls, p in zip(self.classes, probs, strict=True):
            scores[cls] = float(p)
        top = max(scores, key=scores.get)
        return Prediction(category=top, confidence=scores[top], scores=scores, coverage=1.0)


def pool_imagenet(probs: np.ndarray, label_index: dict[str, list[int]]) -> Prediction:
    """Pool 1000 ImageNet probabilities into our categories.

    - mass[c]     = total probability on ImageNet labels mapped to category c
    - scores      = mass normalised over the 6 categories (for the bar chart)
    - confidence  = mass of the winning category, i.e. how much of the model's belief actually supports
                    it. A photo the model doesn't recognise gets low confidence and the app asks the
                    user to confirm, instead of showing a confident guess.
    """
    mass = {c: float(probs[idx].sum()) if idx else 0.0 for c, idx in label_index.items()}
    coverage = sum(mass.values())
    if coverage < 1e-6:
        uniform = 1.0 / len(CATEGORIES)
        return Prediction("other", 0.0, {c: uniform for c in CATEGORIES}, 0.0)
    scores = {c: mass[c] / coverage for c in CATEGORIES}
    top = max(scores, key=scores.get)
    return Prediction(
        category=top, confidence=min(1.0, mass[top]), scores=scores, coverage=min(1.0, coverage)
    )


def build_label_index(labels: list[str]) -> tuple[dict[str, list[int]], list[str]]:
    """Map each category to ImageNet output indices. Returns (index, names that were not found)."""
    pos = {name.lower(): i for i, name in enumerate(labels)}
    index: dict[str, list[int]] = {}
    missing: list[str] = []
    for cat, names in IMAGENET_LABELS_BY_CATEGORY.items():
        index[cat] = []
        for n in names:
            if n.lower() in pos:
                index[cat].append(pos[n.lower()])
            else:
                missing.append(n)
    return index, missing


class ImageNetFallback:
    model_version = "imagenet-fallback"
    val_accuracy = None

    def __init__(self, fallback_dir: Path):
        self.interp = _interpreter(fallback_dir / "mobilenet_v2_imagenet.tflite")
        labels = json.loads((fallback_dir / "imagenet_labels.json").read_text())
        self.label_index, missing = build_label_index(labels)
        if missing:
            log.warning("ImageNet labels not found (ignored): %s", missing)
        self.input_size = int(self.interp.get_input_details()[0]["shape"][1])
        self.metrics: dict = {}

    def predict(self, x: np.ndarray) -> Prediction:
        return pool_imagenet(_softmax_if_needed(_run(self.interp, x)), self.label_index)


def load_predictor(model_dir: Path, fallback_dir: Path) -> Predictor:
    if (model_dir / "model.tflite").exists() and (model_dir / "classes.json").exists():
        log.info("loading trained model from %s", model_dir)
        return TrainedModel(model_dir)
    log.warning("no trained model in %s; using the ImageNet fallback", model_dir)
    return ImageNetFallback(fallback_dir)
