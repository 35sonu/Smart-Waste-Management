import numpy as np
import pytest
from PIL import Image

from app.preprocess import InvalidImage, load_image, to_model_input
from tests.conftest import image_bytes


def test_output_shape_and_range():
    x = to_model_input(load_image(image_bytes(size=(640, 480), color=(255, 0, 0))))
    assert x.shape == (1, 224, 224, 3)
    assert x.dtype == np.float32
    assert x.min() >= -1.0 and x.max() <= 1.0
    # mobilenet_v2.preprocess_input: 255 -> 1, 0 -> -1
    assert np.allclose(x[0, 100, 100], [1.0, -1.0, -1.0])


def test_converts_grayscale_and_alpha_to_rgb():
    import io

    buf = io.BytesIO()
    Image.new("LA", (50, 50)).save(buf, "PNG")
    assert load_image(buf.getvalue()).mode == "RGB"


def test_applies_exif_orientation():
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90°
    img = load_image(image_bytes("JPEG", size=(400, 200), exif=exif))
    assert img.size == (200, 400)


def test_rejects_non_images():
    with pytest.raises(InvalidImage):
        load_image(b"definitely not an image")
