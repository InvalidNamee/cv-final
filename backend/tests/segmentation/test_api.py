import json
from base64 import b64decode
from threading import Lock
from types import SimpleNamespace

import cv2
import numpy as np
import pytest

from segmentation import registry, service
from processing import MAX_BODY_BYTES, MAX_IMAGE_BYTES

DEFAULT_IMAGE = np.indices((180, 240), dtype=np.uint8).sum(0).astype(np.uint8)


def encode(image=None, extension=".png"):
    ok, data = cv2.imencode(extension, DEFAULT_IMAGE if image is None else image)
    assert ok
    return data.tobytes()


def submit(client, algorithm="threshold", params="{}", image=None, filename="sample.png"):
    return client.post(
        "/api/segmentation", files={"image": (filename, encode() if image is None else image)},
        data={"algorithm": algorithm, "params": params},
    )


def fake_torch(cuda, mps):
    return SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: cuda),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: mps)),
        OutOfMemoryError=type("OutOfMemoryError", (RuntimeError,), {}),
    )


def test_model_catalog_lists_five_methods_with_parameters(client, weight_dir, monkeypatch):
    monkeypatch.setattr(registry, "deep_runtime",
                        lambda: (fake_torch(True, True), None, {"deeplabv3_resnet50": None, "lraspp_mobilenet_v3_large": None}))
    monkeypatch.delenv("PYTORCH_ENABLE_MPS_FALLBACK", raising=False)
    monkeypatch.setattr(registry, "weight_ready",
                        lambda definition, directory=None: definition.id == "deeplabv3_resnet50")

    status = client.get("/api/segmentation/models").json()
    assert status["runtimeAvailable"] is True
    assert status["availableDevices"] == ["cuda", "mps", "cpu"]
    assert status["preferredDevice"] == "cuda"
    assert status["modelDir"] == str(weight_dir)
    methods = {entry["id"]: entry for entry in status["methods"]}
    assert list(methods) == list(registry.METHODS)
    assert methods["threshold"]["group"] == "traditional"
    assert methods["threshold"]["availableDevices"] == ["cpu"]
    assert methods["threshold"]["defaultParams"] == service.DEFAULT_PARAMS["threshold"]
    assert methods["threshold"]["supportedParams"]["blockSize"]["max"] == 99
    assert methods["deeplabv3_resnet50"]["paradigm"] == "deep"
    assert methods["deeplabv3_resnet50"]["weightReady"] is True
    assert methods["lraspp_mobilenet_v3_large"]["weightReady"] is False
    assert [stage["id"] for stage in methods["deeplabv3_resnet50"]["stages"]][-1] == "mask"
    assert methods["lraspp_mobilenet_v3_large"]["parameterCount"] == 3_221_538


def test_app_starts_without_optional_torch(client, monkeypatch):
    import subprocess
    import sys
    from pathlib import Path

    code = (
        "import sys; sys.modules['torch'] = None; sys.modules['torchvision'] = None; "
        "from main import app; from segmentation import registry, traditional; "
        "status = registry.model_status(); "
        "assert status['runtimeAvailable'] is False; "
        "assert callable(traditional.threshold); "
        "print('ok')"
    )
    completed = subprocess.run(
        [sys.executable, "-c", code], cwd=Path(__file__).resolve().parents[2],
        capture_output=True, text=True,
    )
    assert completed.returncode == 0, completed.stderr


def test_missing_dependencies_and_weights_are_reported(client, monkeypatch, weight_dir):
    import sys

    monkeypatch.setitem(sys.modules, "torch", None)
    monkeypatch.setitem(sys.modules, "torchvision", None)
    status = client.get("/api/segmentation/models").json()
    assert status["runtimeAvailable"] is False
    methods = {entry["id"]: entry for entry in status["methods"]}
    assert methods["deeplabv3_resnet50"]["availableDevices"] == []
    assert methods["deeplabv3_resnet50"]["dependencyReady"] is False
    assert methods["threshold"]["availableDevices"] == ["cpu"]
    assert submit(client, "deeplabv3_resnet50").status_code == 503
    assert client.get("/api/health").json() == {"status": "ok"}


@pytest.mark.parametrize("algorithm", list(registry.DEEP_METHODS))
def test_missing_local_weight_returns_service_unavailable(client, algorithm, weight_dir):
    response = submit(client, algorithm)
    assert response.status_code == 503
    assert "权重" in response.json()["detail"]


def test_dispatch_routes_to_traditional_and_deep(client, monkeypatch):
    threshold = {"algorithm": "threshold", "artifacts": {}}
    watershed = {"algorithm": "watershed", "artifacts": {}}
    kmeans = {"algorithm": "color_kmeans", "artifacts": {}}
    deep = {"algorithm": "deeplabv3_resnet50", "artifacts": {}}
    calls = []
    monkeypatch.setattr(service.traditional, "threshold",
                        lambda image, params, started, decode_ms: calls.append(("threshold", params)) or threshold)
    monkeypatch.setattr(service.traditional, "watershed",
                        lambda image, params, started, decode_ms: calls.append(("watershed", params)) or watershed)
    monkeypatch.setattr(service.traditional, "color_kmeans",
                        lambda image, params, started, decode_ms: calls.append(("kmeans", params)) or kmeans)
    monkeypatch.setattr(service, "detect_deep",
                        lambda algorithm, image, definition, started, decode_ms: (
                            calls.append(("deep", algorithm)) or deep))

    assert submit(client, "threshold", '{"mode":"otsu"}').json() == threshold
    assert submit(client, "watershed", '{"seedRatio":0.5}').json() == watershed
    assert submit(client, "color_kmeans", '{"clusters":3}').json() == kmeans
    assert submit(client, "deeplabv3_resnet50", "{}").json() == deep
    assert calls[0] == ("threshold", service.DEFAULT_PARAMS["threshold"] | {"mode": "otsu"})
    assert calls[1][1]["seedRatio"] == 0.5
    assert calls[2][1]["clusters"] == 3
    assert calls[3] == ("deep", "deeplabv3_resnet50")


@pytest.mark.parametrize("algorithm,params", [
    ("threshold", '{"mode":"median"}'),
    ("threshold", '{"mode":true}'),
    ("threshold", '{"threshold":300}'),
    ("threshold", '{"blockSize":30}'),
    ("threshold", '{"blockSize":1}'),
    ("threshold", '{"offsetC":-1}'),
    ("threshold", '{"unknown":1}'),
    ("watershed", '{"kernelSize":4}'),
    ("watershed", '{"dilateIterations":0}'),
    ("watershed", '{"seedRatio":0.95}'),
    ("color_kmeans", '{"clusters":1}'),
    ("color_kmeans", '{"clusters":17}'),
    ("color_kmeans", '{"clusters":5.0}'),
    ("deeplabv3_resnet50", '{"threshold":10}'),
    ("threshold", "[]"),
    ("threshold", "{"),
])
def test_bad_parameters(client, algorithm, params):
    assert submit(client, algorithm, params).status_code == 400


def test_clusters_cannot_exceed_pixel_count(client):
    tiny = np.zeros((2, 3, 3), dtype=np.uint8)
    response = submit(client, "color_kmeans", '{"clusters":8}', image=encode(tiny))
    assert response.status_code == 400
    assert "像素" in response.json()["detail"]


def test_invalid_uploads_and_limits(client):
    responses = [
        (client.post("/api/segmentation", json={}), 415),
        (client.post("/api/segmentation", files={"image": ("sample.png", encode())}), 400),
        (submit(client, "unknown"), 400),
        (submit(client, image=b"bad image"), 400),
        (submit(client, image=bytes(MAX_IMAGE_BYTES + 1)), 413),
        (submit(client, image=bytes(MAX_BODY_BYTES + 1)), 413),
        (submit(client, image=encode(np.zeros((2, 4097), np.uint8))), 413),
    ]
    for response, code in responses:
        assert response.status_code == code
        assert isinstance(response.json()["detail"], str)


mock_weights = SimpleNamespace(transforms=lambda: SimpleNamespace(resize_size=[520]))


def test_device_fallback_records_reason(client, monkeypatch):
    monkeypatch.setattr(registry, "deep_runtime",
                        lambda: (fake_torch(True, True), None, {
                            "deeplabv3_resnet50": SimpleNamespace(COCO_WITH_VOC_LABELS_V1=mock_weights),
                            "lraspp_mobilenet_v3_large": SimpleNamespace(COCO_WITH_VOC_LABELS_V1=mock_weights),
                        }))
    monkeypatch.setattr(registry, "device_candidates", lambda _torch: iter(("cuda", "cpu")))
    monkeypatch.setattr(registry, "device_failure",
                        lambda _torch, device, error: device == "cuda" and "not implemented" in str(error))
    monkeypatch.setattr(service.deeplab, "load_model", lambda *args: ("model", Lock()))

    def detect(image, definition, weights, model, device, started, decode_ms):
        if device == "cuda":
            raise RuntimeError("not implemented for 'cuda'")
        return {"algorithm": definition.id, "backend": device, "artifacts": {}}

    monkeypatch.setattr(service.deeplab, "detect", detect)
    result = submit(client, "deeplabv3_resnet50").json()
    assert result["backend"] == "cpu"
    assert "cuda" in result["deviceFallback"] and "已回退" in result["deviceFallback"]


def test_unrelated_runtime_error_is_not_retried(client, monkeypatch):
    monkeypatch.setattr(registry, "deep_runtime",
                        lambda: (fake_torch(True, True), None, {
                            "deeplabv3_resnet50": SimpleNamespace(COCO_WITH_VOC_LABELS_V1=mock_weights),
                            "lraspp_mobilenet_v3_large": SimpleNamespace(COCO_WITH_VOC_LABELS_V1=mock_weights),
                        }))
    monkeypatch.setattr(registry, "device_candidates", lambda _torch: iter(("cuda", "cpu")))
    monkeypatch.setattr(registry, "device_failure", lambda *args: False)
    monkeypatch.setattr(service.deeplab, "load_model", lambda *args: ("model", Lock()))
    attempts = []

    def detect(*args):
        attempts.append(args[4])
        raise RuntimeError("matrix shape mismatch")

    monkeypatch.setattr(service.deeplab, "detect", detect)
    response = submit(client, "deeplabv3_resnet50")
    assert response.status_code == 500
    assert response.json() == {"detail": "图像分割失败，请重试"}
    assert attempts == ["cuda"]


def test_segmentation_samples_are_fetchable(client):
    entries = client.get("/api/segmentation/samples").json()
    assert len(entries) >= 3
    for entry in entries:
        assert entry["url"] == "/api/segmentation/samples/" + entry["filename"]
        image = client.get(entry["url"])
        assert image.status_code == 200 and image.headers["content-type"].startswith("image/")
    assert client.get("/api/segmentation/samples/manifest.json").status_code == 404


def test_threshold_request_returns_real_artifacts(client, sample_image):
    response = submit(client, "threshold", '{"mode":"fixed","threshold":90}', image=encode(sample_image))
    assert response.status_code == 200
    result = response.json()
    assert result["backend"] == "cpu"
    assert set(result["artifacts"]) == {"gray", "source", "mask", "result"}
    assert set(result["timingMs"]) == {"decodeMs", "preprocessMs", "inferenceMs", "postprocessMs", "totalMs"}
    assert 0 <= result["foregroundShare"] <= 1
    mask = cv2.imdecode(np.frombuffer(b64decode(result["artifacts"]["mask"]["imageBase64"]), np.uint8), cv2.IMREAD_GRAYSCALE)
    assert mask.shape == sample_image.shape[:2]
    assert set(np.unique(mask)).issubset({0, 255})
    probes = result["artifacts"]["mask"]["probes"]
    assert probes and all(probe["foreground"] == (probe["gray"] > probe["threshold"]) for probe in probes)
