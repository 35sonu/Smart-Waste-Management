"""Train the WasteWise classifier: MobileNetV2 transfer learning on waste photos.

Dataset: Kaggle "Garbage Classification" (mostafaabla/garbage-classification, 12 folders, ~15k images).
Its 12 folders are mapped to our 6 categories (app/categories.py: KAGGLE_12_TO_6). Folders already
named after our 6 categories (e.g. TrashNet-style data) are used as-is.

Pipeline
  1. Stratified split: 70% train / 15% validation (early stopping) / 15% test (held out, reported).
  2. Stage 1: ImageNet MobileNetV2 base frozen, train a new 6-way softmax head.
  3. Stage 2: unfreeze the top of the base (from --fine-tune-at) and fine-tune with a 100x lower LR.
  4. Evaluate on the test split: accuracy, confusion matrix, per-class precision/recall/F1.
  5. Export model.keras, model.tflite (dynamic-range quantised), classes.json, metrics.json, and the
     test accuracy of the TFLite file itself (the file the service actually runs).

    python train/train.py --data /content/data/garbage_classification --out models
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
import time
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import tensorflow as tf

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.categories import CATEGORIES, KAGGLE_12_TO_6  # noqa: E402

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp"}
AUTOTUNE = tf.data.AUTOTUNE


def find_class_root(data: Path) -> Path:
    """Descend through single wrapper folders until we reach the folder that holds the class folders."""
    known = set(KAGGLE_12_TO_6) | set(CATEGORIES)
    root = data
    for _ in range(4):
        subdirs = [d for d in root.iterdir() if d.is_dir()]
        if any(d.name.lower() in known for d in subdirs):
            return root
        if len(subdirs) == 1:
            root = subdirs[0]
            continue
        break
    raise SystemExit(f"No class folders found under {data} (expected some of {sorted(known)})")


def list_images(root: Path, max_per_class: int | None, seed: int) -> tuple[list[str], list[int], dict]:
    paths: list[str] = []
    labels: list[int] = []
    source_counts: dict[str, int] = {}
    rng = random.Random(seed)
    for folder in sorted(d for d in root.iterdir() if d.is_dir()):
        name = folder.name.lower()
        category = KAGGLE_12_TO_6.get(name) or (name if name in CATEGORIES else None)
        if category is None:
            print(f"  skipping unknown folder {folder.name!r}")
            continue
        files = sorted(str(p) for p in folder.rglob("*") if p.suffix.lower() in IMAGE_EXTS)
        rng.shuffle(files)
        if max_per_class:
            files = files[:max_per_class]
        source_counts[folder.name] = len(files)
        paths += files
        labels += [CATEGORIES.index(category)] * len(files)
    return paths, labels, source_counts


def stratified_split(labels: list[int], seed: int, val: float, test: float):
    rng = random.Random(seed)
    by_class: dict[int, list[int]] = {}
    for i, y in enumerate(labels):
        by_class.setdefault(y, []).append(i)
    tr, va, te = [], [], []
    for idx in by_class.values():
        rng.shuffle(idx)
        n_te = max(1, round(len(idx) * test))
        n_va = max(1, round(len(idx) * val))
        te += idx[:n_te]
        va += idx[n_te : n_te + n_va]
        tr += idx[n_te + n_va :]
    return tr, va, te


def load_and_fit(path: tf.Tensor, size: int) -> tf.Tensor:
    """Decode, centre-crop to square and resize. Mirrors app/preprocess.py (ImageOps.fit)."""
    img = tf.io.decode_image(tf.io.read_file(path), channels=3, expand_animations=False)
    h, w = tf.shape(img)[0], tf.shape(img)[1]
    side = tf.minimum(h, w)
    img = tf.image.crop_to_bounding_box(img, (h - side) // 2, (w - side) // 2, side, side)
    img = tf.image.resize(img, (size, size), method="bilinear")
    return tf.cast(img, tf.float32)


def make_dataset(paths, labels, size, batch, training, seed):
    ds = tf.data.Dataset.from_tensor_slices((paths, labels))
    if training:
        ds = ds.shuffle(len(paths), seed=seed, reshuffle_each_iteration=True)
    ds = ds.map(lambda p, y: (load_and_fit(p, size), y), num_parallel_calls=AUTOTUNE)
    if training:
        augment = tf.keras.Sequential(
            [
                tf.keras.layers.RandomFlip("horizontal"),
                tf.keras.layers.RandomRotation(0.08),
                tf.keras.layers.RandomZoom(0.1),
                tf.keras.layers.RandomContrast(0.1),
            ]
        )
        ds = ds.map(lambda x, y: (augment(x, training=True), y), num_parallel_calls=AUTOTUNE)
    ds = ds.map(
        lambda x, y: (tf.keras.applications.mobilenet_v2.preprocess_input(x), y), num_parallel_calls=AUTOTUNE
    )
    return ds.batch(batch).prefetch(AUTOTUNE)


def build_model(size: int, weights: str | None) -> tuple[tf.keras.Model, tf.keras.Model]:
    base = tf.keras.applications.MobileNetV2(include_top=False, weights=weights, input_shape=(size, size, 3))
    base.trainable = False
    inputs = tf.keras.Input((size, size, 3))
    x = base(inputs, training=False)  # keep BatchNorm in inference mode, also while fine-tuning
    x = tf.keras.layers.GlobalAveragePooling2D()(x)
    x = tf.keras.layers.Dropout(0.2)(x)
    outputs = tf.keras.layers.Dense(len(CATEGORIES), activation="softmax", name="waste_category")(x)
    return tf.keras.Model(inputs, outputs), base


def evaluate(y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    k = len(CATEGORIES)
    cm = np.zeros((k, k), dtype=int)
    for t, p in zip(y_true, y_pred, strict=True):
        cm[t, p] += 1
    per_class = {}
    for i, c in enumerate(CATEGORIES):
        tp = cm[i, i]
        precision = tp / cm[:, i].sum() if cm[:, i].sum() else 0.0
        recall = tp / cm[i, :].sum() if cm[i, :].sum() else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        per_class[c] = {
            "precision": round(float(precision), 4),
            "recall": round(float(recall), 4),
            "f1": round(float(f1), 4),
            "support": int(cm[i, :].sum()),
        }
    return {
        "accuracy": round(float(np.trace(cm) / cm.sum()), 4),
        "per_class": per_class,
        "confusion_matrix": {"labels": CATEGORIES, "rows_true_cols_pred": cm.tolist()},
    }


def to_tflite(model: tf.keras.Model, out: Path) -> Path:
    saved = out / "_saved_model"
    model.export(str(saved))  # SavedModel export is the most reliable path to TFLite with Keras 3
    converter = tf.lite.TFLiteConverter.from_saved_model(str(saved))
    converter.optimizations = [tf.lite.Optimize.DEFAULT]
    path = out / "model.tflite"
    path.write_bytes(converter.convert())
    tf.io.gfile.rmtree(str(saved))
    return path


def tflite_predict(path: Path, ds) -> np.ndarray:
    interp = tf.lite.Interpreter(model_path=str(path))
    interp.allocate_tensors()
    inp, outp = interp.get_input_details()[0], interp.get_output_details()[0]
    preds = []
    for xb, _ in ds:
        for x in xb.numpy():
            interp.set_tensor(inp["index"], x[np.newaxis].astype(np.float32))
            interp.invoke()
            preds.append(int(np.argmax(interp.get_tensor(outp["index"])[0])))
    return np.array(preds)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True, type=Path)
    ap.add_argument("--out", default=Path("models"), type=Path)
    ap.add_argument("--img", type=int, default=224)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--epochs-head", type=int, default=10)
    ap.add_argument("--epochs-fine", type=int, default=10)
    ap.add_argument("--fine-tune-at", type=int, default=100, help="unfreeze base layers from this index")
    ap.add_argument("--val", type=float, default=0.15)
    ap.add_argument("--test", type=float, default=0.15)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--max-per-class", type=int, default=None, help="cap images per folder (smoke tests)")
    ap.add_argument("--no-pretrained", action="store_true", help="random init (offline smoke tests only)")
    args = ap.parse_args()

    tf.keras.utils.set_random_seed(args.seed)
    args.out.mkdir(parents=True, exist_ok=True)
    started = time.time()

    root = find_class_root(args.data)
    paths, labels, source_counts = list_images(root, args.max_per_class, args.seed)
    if not paths:
        raise SystemExit("No images found")
    present = sorted(set(labels))
    if len(present) < len(CATEGORIES):
        print(
            f"WARNING: categories with no images: {[c for i, c in enumerate(CATEGORIES) if i not in present]}"
        )
    tr, va, te = stratified_split(labels, args.seed, args.val, args.test)
    p, y = np.array(paths), np.array(labels)
    print(f"{len(paths)} images from {root}: train {len(tr)}, val {len(va)}, test {len(te)}")

    train_ds = make_dataset(p[tr], y[tr], args.img, args.batch, True, args.seed)
    val_ds = make_dataset(p[va], y[va], args.img, args.batch, False, args.seed)
    test_ds = make_dataset(p[te], y[te], args.img, args.batch, False, args.seed)

    # Balanced class weights: "other" (clothes, shoes, trash, battery) dominates the Kaggle data.
    counts = Counter(y[tr].tolist())
    class_weight = {i: len(tr) / (len(counts) * counts[i]) for i in counts}

    model, base = build_model(args.img, None if args.no_pretrained else "imagenet")
    stop = lambda: tf.keras.callbacks.EarlyStopping(  # noqa: E731
        monitor="val_accuracy", patience=3, restore_best_weights=True
    )

    model.compile(
        optimizer=tf.keras.optimizers.Adam(1e-3), loss="sparse_categorical_crossentropy", metrics=["accuracy"]
    )
    h1 = model.fit(
        train_ds,
        validation_data=val_ds,
        epochs=args.epochs_head,
        class_weight=class_weight,
        callbacks=[stop()],
    )

    base.trainable = True
    for layer in base.layers[: args.fine_tune_at]:
        layer.trainable = False
    model.compile(
        optimizer=tf.keras.optimizers.Adam(1e-5), loss="sparse_categorical_crossentropy", metrics=["accuracy"]
    )
    h2 = model.fit(
        train_ds,
        validation_data=val_ds,
        epochs=args.epochs_fine,
        class_weight=class_weight,
        callbacks=[stop()],
    )

    val_acc = float(model.evaluate(val_ds, verbose=0)[1])
    y_test = y[te]
    keras_pred = np.argmax(model.predict(test_ds, verbose=0), axis=1)
    keras_eval = evaluate(y_test, keras_pred)

    model.save(args.out / "model.keras")
    tflite_path = to_tflite(model, args.out)
    tflite_eval = evaluate(y_test, tflite_predict(tflite_path, test_ds))

    version = f"waste-mnv2-{datetime.now(UTC):%Y%m%d}"
    (args.out / "classes.json").write_text(json.dumps(CATEGORIES))
    metrics = {
        "model_version": version,
        "trained_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "dataset": {
            "name": (
                "Kaggle Garbage Classification (mostafaabla/garbage-classification)"
                if "battery" in {k.lower() for k in source_counts}
                else str(root.name)
            ),
            "source_folders": source_counts,
            "mapping": {k: v for k, v in KAGGLE_12_TO_6.items() if k in {s.lower() for s in source_counts}},
            "split": {
                "train": len(tr),
                "val": len(va),
                "test": len(te),
                "seed": args.seed,
                "stratified": True,
            },
            "train_class_counts": {CATEGORIES[i]: int(n) for i, n in sorted(counts.items())},
        },
        "training": {
            "base": "MobileNetV2 (ImageNet)" if not args.no_pretrained else "MobileNetV2 (random init)",
            "img_size": args.img,
            "epochs_head_run": len(h1.history["loss"]),
            "epochs_fine_run": len(h2.history["loss"]),
            "fine_tune_at": args.fine_tune_at,
            "class_weight": {CATEGORIES[i]: round(w, 3) for i, w in class_weight.items()},
            "tensorflow": tf.__version__,
            "seconds": round(time.time() - started),
        },
        "val_accuracy": round(val_acc, 4),
        # Held-out test accuracy of the quantised TFLite file the service serves: the number to quote.
        "test_accuracy": tflite_eval["accuracy"],
        "test_accuracy_keras": keras_eval["accuracy"],
        "per_class": tflite_eval["per_class"],
        "confusion_matrix": tflite_eval["confusion_matrix"],
    }
    (args.out / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(
        json.dumps(
            {
                k: metrics[k]
                for k in ("model_version", "val_accuracy", "test_accuracy", "test_accuracy_keras")
            },
            indent=2,
        )
    )
    print(f"Saved to {args.out.resolve()}: model.keras, model.tflite, classes.json, metrics.json")
    if not math.isfinite(val_acc):
        raise SystemExit("Training diverged")


if __name__ == "__main__":
    main()
