"""Image decoding and MobileNetV2 preprocessing (numpy only, no TensorFlow at runtime)."""

import io

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

INPUT_SIZE = 224
# Decompression-bomb guard: refuse images that would expand past ~50 megapixels.
Image.MAX_IMAGE_PIXELS = 50_000_000


class InvalidImage(ValueError):
    pass


def load_image(data: bytes) -> Image.Image:
    """Decode bytes into an upright RGB image (EXIF orientation applied)."""
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError) as exc:
        raise InvalidImage("The file is not a readable image") from exc
    img = ImageOps.exif_transpose(img)
    return img.convert("RGB")


def to_model_input(img: Image.Image, size: int = INPUT_SIZE) -> np.ndarray:
    """Centre-crop to a square, resize to size x size and scale to [-1, 1].

    Matches tf.keras.applications.mobilenet_v2.preprocess_input (x / 127.5 - 1) and the training
    pipeline, which also crops to the aspect ratio before resizing.
    """
    square = ImageOps.fit(img, (size, size), method=Image.Resampling.BILINEAR)
    x = np.asarray(square, dtype=np.float32)
    x = x / 127.5 - 1.0
    return x[np.newaxis, ...]
