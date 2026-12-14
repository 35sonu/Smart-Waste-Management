import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.categories import CATEGORIES
from app.main import create_app
from app.model import Prediction


class FakePredictor:
    """Deterministic stand-in so API tests don't need the TFLite runtime or model files."""

    model_version = "fake-test"
    val_accuracy = 0.9
    input_size = 224
    metrics = {"test_accuracy": 0.88}

    def __init__(self):
        self.last_input: np.ndarray | None = None

    def predict(self, x: np.ndarray) -> Prediction:
        self.last_input = x
        scores = {c: 0.02 for c in CATEGORIES}
        scores["glass"] = 0.9
        return Prediction("glass", 0.9, scores, 1.0)


@pytest.fixture
def fake():
    return FakePredictor()


@pytest.fixture
def client(fake):
    with TestClient(create_app(fake)) as c:
        yield c


def image_bytes(fmt="PNG", size=(320, 240), color=(30, 160, 60), exif=None) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", size, color)
    if exif is not None:
        img.save(buf, fmt, exif=exif)
    else:
        img.save(buf, fmt)
    return buf.getvalue()
