"""Build-time step: export stock ImageNet MobileNetV2 to TFLite for the "imagenet-fallback" model.

Runs in the Docker build stage (needs TensorFlow); the runtime image only needs the TFLite runtime.
Fails if any label in app/categories.py does not exist in ImageNet, so mapping typos can't ship.

    python train/export_fallback.py --out fallback
"""

import argparse
import json
import sys
from pathlib import Path

import tensorflow as tf

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.model import build_label_index  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="fallback")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    index_path = tf.keras.utils.get_file(
        "imagenet_class_index.json",
        "https://storage.googleapis.com/download.tensorflow.org/data/imagenet_class_index.json",
    )
    raw = json.loads(Path(index_path).read_text())
    labels = [raw[str(i)][1] for i in range(1000)]
    _, missing = build_label_index(labels)
    if missing:
        sys.exit(f"Unknown ImageNet labels in IMAGENET_LABELS_BY_CATEGORY: {missing}")
    (out / "imagenet_labels.json").write_text(json.dumps(labels))

    model = tf.keras.applications.MobileNetV2(weights="imagenet", input_shape=(224, 224, 3))
    converter = tf.lite.TFLiteConverter.from_keras_model(model)
    converter.optimizations = [tf.lite.Optimize.DEFAULT]  # dynamic-range quantisation: ~4x smaller
    (out / "mobilenet_v2_imagenet.tflite").write_bytes(converter.convert())
    print(f"wrote {out}/mobilenet_v2_imagenet.tflite and imagenet_labels.json")


if __name__ == "__main__":
    main()
