# Training the WasteWise classifier

The service runs whichever model it finds:

| Present in `models/` | Model served | `model_version` |
|---|---|---|
| `model.tflite` + `classes.json` (+ `metrics.json`) | MobileNetV2 fine-tuned on waste photos | `waste-mnv2-YYYYMMDD` |
| nothing | Stock ImageNet MobileNetV2, 1000 classes pooled into 6 | `imagenet-fallback` |

The fallback is not trained on waste. The app labels it as such and asks users to confirm low-confidence results.

## Dataset
Kaggle **Garbage Classification** (`mostafaabla/garbage-classification`): about 15,150 images in 12 folders.
The folders are mapped to our 6 categories in `app/categories.py`:

| Kaggle folder | Category |
|---|---|
| plastic | plastic |
| paper, cardboard | paper |
| brown-glass, green-glass, white-glass | glass |
| metal | metal |
| biological | organic |
| battery, clothes, shoes, trash | other |

The data is imbalanced (clothes alone is about a third), so training uses balanced class weights.

## Split and metrics
- Stratified **70 / 15 / 15** split (train / validation / test), seed 42.
- Validation drives early stopping. **Test is never seen during training.**
- `metrics.json` records the test accuracy of the exported, quantised `model.tflite` (the file the service runs), plus the Keras model's test accuracy, per-class precision, recall and F1, and the confusion matrix.

## Run it
- **Google Colab (recommended, free GPU):** open `colab_train.ipynb` and follow the cells.
- **Locally:**
  ```bash
  pip install -r requirements-train.txt
  kaggle datasets download -d mostafaabla/garbage-classification -p data --unzip
  python train/train.py --data data --out models
  ```

Then rebuild the classifier image (`docker compose build classifier`). `/model-info` reports the new version and accuracy.
