# --- WasteWise classifier service (Service 1) ---

# Stage 1: TensorFlow (build time only) exports stock ImageNet MobileNetV2 to TFLite for the
# "imagenet-fallback" model, used until a waste-trained model is placed in models/.
FROM python:3.12-slim AS tf
WORKDIR /build
COPY requirements-train.txt .
RUN pip install --no-cache-dir -r requirements-train.txt

FROM tf AS fallback
COPY app/ ./app/
COPY train/export_fallback.py ./train/
RUN python train/export_fallback.py --out /fallback

# Stage 2: runtime with the lightweight TFLite runtime only (no TensorFlow, fits small instances).
FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MODEL_DIR=/srv/models FALLBACK_DIR=/srv/fallback
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY --from=fallback /fallback ./fallback
COPY app/ ./app/
# A trained model (model.tflite + classes.json + metrics.json) dropped into models/ is used automatically.
COPY models/ ./models/
RUN useradd --system --no-create-home app && chown -R app /srv
USER app
EXPOSE 8001
HEALTHCHECK --interval=20s --timeout=5s --start-period=30s --retries=5 CMD python -c "import urllib.request,os; urllib.request.urlopen(f'http://localhost:{os.environ.get(\"PORT\",\"8001\")}/health')"
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8001}"]
