from tests.conftest import image_bytes


def test_health_reports_loaded_model(client):
    body = client.get("/health").json()
    assert body["model_loaded"] is True
    assert body["model_version"] == "fake-test"


def test_model_info(client):
    info = client.get("/model-info").json()
    assert info["classes"] == ["plastic", "paper", "glass", "metal", "organic", "other"]
    assert info["groups"]["organic"] == "organic"
    assert info["input_size"] == [224, 224, 3]
    assert info["test_accuracy"] == 0.88
    assert info["fallback"] is False


def test_predict_returns_category_group_scores(client, fake):
    res = client.post("/predict", files={"file": ("bottle.jpg", image_bytes("JPEG"), "image/jpeg")})
    assert res.status_code == 200
    body = res.json()
    assert body["category"] == "glass"
    assert body["group"] == "recyclable"
    assert body["confidence"] == 0.9
    assert set(body["scores"]) == {"plastic", "paper", "glass", "metal", "organic", "other"}
    assert body["model_version"] == "fake-test"
    assert body["latency_ms"] >= 0
    assert fake.last_input.shape == (1, 224, 224, 3)


def test_predict_rejects_non_images_with_422(client):
    res = client.post("/predict", files={"file": ("notes.txt", b"hello", "text/plain")})
    assert res.status_code == 422


def test_predict_rejects_empty_upload(client):
    assert client.post("/predict", files={"file": ("e.jpg", b"", "image/jpeg")}).status_code == 422


def test_predict_rejects_files_over_5mb_with_413(client):
    big = b"\xff" * (5 * 1024 * 1024 + 1)
    assert client.post("/predict", files={"file": ("big.jpg", big, "image/jpeg")}).status_code == 413


def test_predict_requires_a_file(client):
    assert client.post("/predict").status_code == 422


def test_service_token_required_when_set(client, monkeypatch):
    monkeypatch.setenv("SERVICE_TOKEN", "s3cret-token-for-tests")
    assert client.get("/model-info").status_code == 401
    assert client.get("/model-info", headers={"X-Service-Token": "wrong"}).status_code == 401
    assert client.get("/model-info", headers={"X-Service-Token": "s3cret-token-for-tests"}).status_code == 200
    assert client.get("/health").status_code == 200  # health stays open for the platform's checks
