import json
from base64 import b64decode
from threading import Lock
from types import SimpleNamespace
from unittest.mock import Mock

import cv2
import numpy as np
import pytest

from detection import registry, service
from processing import MAX_BODY_BYTES, MAX_IMAGE_BYTES

DEFAULT_IMAGE = np.indices((160, 96), dtype=np.uint8).sum(0).astype(np.uint8)


def encode(image=None, extension=".png"):
    ok, data = cv2.imencode(extension, DEFAULT_IMAGE if image is None else image)
    assert ok
    return data.tobytes()


def submit(client, algorithm="sliding_window_hog", params="{}", image=None, filename="sample.png"):
    return client.post(
        "/api/detection", files={"image": (filename, encode() if image is None else image)},
        data={"algorithm": algorithm, "params": params},
    )


def fake_torch(cuda, mps):
    return SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: cuda),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: mps)),
        OutOfMemoryError=type("OutOfMemoryError", (RuntimeError,), {}),
    )


def test_model_catalog_lists_four_methods_with_parameters(client, weight_dir, monkeypatch):
    monkeypatch.setattr(registry, "deep_runtime", lambda: (fake_torch(True, True), None, None))
    monkeypatch.setattr(registry, "ultralytics_available", lambda: True)
    monkeypatch.setattr(registry, "selective_search_available", lambda: True)
    monkeypatch.delenv("PYTORCH_ENABLE_MPS_FALLBACK", raising=False)
    path = weight_dir / registry.METHODS["yolov8n"].weight_filename
    path.write_bytes(b"yolov8n")
    monkeypatch.setattr(registry, "weight_ready", lambda definition, directory=None: definition.id == "yolov8n")

    status = client.get("/api/detection/models").json()
    assert status["runtimeAvailable"] is True
    assert status["availableDevices"] == ["cuda", "mps", "cpu"]
    assert status["preferredDevice"] == "cuda"
    assert status["modelDir"] == str(weight_dir)
    methods = {entry["id"]: entry for entry in status["methods"]}
    assert list(methods) == list(registry.METHODS)
    assert methods["sliding_window_hog"]["group"] == "traditional"
    assert methods["sliding_window_hog"]["availableDevices"] == ["cpu"]
    assert methods["selective_search"]["paradigm"] == "traditional"
    assert methods["fasterrcnn_resnet50_fpn_v2"]["labelSpace"] == "coco-80"
    assert methods["yolov8n"]["weightReady"] is True
    assert not methods["fasterrcnn_resnet50_fpn_v2"]["weightReady"]
    assert methods["yolov8n"]["defaultParams"] == service.DEFAULT_PARAMS["yolov8n"]
    assert methods["yolov8n"]["supportedParams"]["maxDetections"]["max"] == 100
    assert [stage["id"] for stage in methods["yolov8n"]["stages"]][0] == "preprocess"


def test_app_starts_without_optional_detection_dependencies():
    import subprocess
    import sys
    from pathlib import Path

    code = (
        "import sys; "
        "sys.modules['torch'] = None; sys.modules['torchvision'] = None; sys.modules['ultralytics'] = None; "
        "from main import app; "
        "from detection import registry; "
        "status = registry.model_status(); "
        "assert status['runtimeAvailable'] is False and status['yoloAvailable'] is False; "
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
    monkeypatch.setitem(sys.modules, "ultralytics", None)
    status = client.get("/api/detection/models").json()
    assert status["runtimeAvailable"] is False
    assert status["yoloAvailable"] is False
    methods = {entry["id"]: entry for entry in status["methods"]}
    for algorithm in registry.DEEP_METHODS:
        assert methods[algorithm]["availableDevices"] == []
        assert methods[algorithm]["dependencyReady"] is False
    assert methods["sliding_window_hog"]["availableDevices"] == ["cpu"]
    assert submit(client, "fasterrcnn_resnet50_fpn_v2").status_code == 503
    assert submit(client, "yolov8n").status_code == 503
    assert client.get("/api/health").json() == {"status": "ok"}


@pytest.mark.parametrize("algorithm", list(registry.DEEP_METHODS))
def test_missing_local_weight_returns_service_unavailable(client, algorithm, weight_dir):
    response = submit(client, algorithm)
    assert response.status_code == 503
    assert "权重" in response.json()["detail"]


def test_dispatch_routes_to_traditional_and_deep_implementations(client, monkeypatch):
    monkeypatch.setattr(registry, "selective_search_available", lambda: True)
    sliding = {"algorithm": "sliding_window_hog", "backend": "cpu", "detections": [], "artifacts": {}}
    selective = {"algorithm": "selective_search", "backend": "cpu", "candidates": {"total": 3}, "artifacts": {}}
    deep = {"algorithm": "yolov8n", "backend": "cpu", "detections": [], "artifacts": {}}
    calls = []

    monkeypatch.setattr(service.traditional, "sliding_window_hog",
                        lambda image, params, started, decode_ms: calls.append(("hog", params)) or sliding)
    monkeypatch.setattr(service.traditional, "selective_search",
                        lambda image, params, started, decode_ms: calls.append(("search", params)) or selective)
    monkeypatch.setattr(service, "detect_deep",
                        lambda algorithm, image, params, definition, started, decode_ms: (
                            calls.append(("deep", algorithm, params)) or deep))

    assert submit(client, "sliding_window_hog", '{"scoreThreshold":0.7}').json() == sliding
    assert submit(client, "selective_search", '{"strategy":"quality"}').json() == selective
    assert submit(client, "yolov8n", '{"maxDetections":3}').json() == deep
    assert calls[0] == ("hog", service.DEFAULT_PARAMS["sliding_window_hog"] | {"scoreThreshold": 0.7})
    assert calls[1] == ("search", service.DEFAULT_PARAMS["selective_search"] | {"strategy": "quality"})
    assert calls[2][0] == "deep" and calls[2][2]["maxDetections"] == 3


@pytest.mark.parametrize("algorithm,params", [
    ("sliding_window_hog", '{"scale":1.0}'),
    ("sliding_window_hog", '{"scale":2.5}'),
    ("sliding_window_hog", '{"scale":true}'),
    ("sliding_window_hog", '{"winStride":20}'),
    ("sliding_window_hog", '{"winStride":8.0}'),
    ("sliding_window_hog", '{"nmsThreshold":1.5}'),
    ("sliding_window_hog", '{"unknown":1}'),
    ("selective_search", '{"strategy":"medium"}'),
    ("selective_search", '{"maxCandidates":5}'),
    ("selective_search", '{"maxCandidates":10.0}'),
    ("fasterrcnn_resnet50_fpn_v2", '{"maxDetections":0}'),
    ("yolov8n", '{"scoreThreshold":1.2}'),
    ("yolov8n", '[]'),
    ("yolov8n", "{"),
])
def test_bad_parameters(client, algorithm, params):
    assert submit(client, algorithm, params).status_code == 400


@pytest.mark.parametrize("algorithm,params", [
    ("sliding_window_hog", {"scale": 1.05, "winStride": 8, "scoreThreshold": -0.5, "nmsThreshold": 0.9}),
    ("sliding_window_hog", {"winStride": 64}),
    ("selective_search", {"strategy": "quality", "maxCandidates": 500}),
    ("fasterrcnn_resnet50_fpn_v2", {"maxDetections": 1}),
    ("yolov8n", {"scoreThreshold": 0.05, "nmsThreshold": 0.95, "maxDetections": 100}),
])
def test_valid_parameter_boundaries(algorithm, params):
    assert service.request_params(algorithm, params)[list(params)[0]] == next(iter(params.values()))


def test_invalid_uploads_and_limits(client):
    responses = [
        (client.post("/api/detection", json={}), 415),
        (client.post("/api/detection", files={"image": ("sample.png", encode())}), 400),
        (submit(client, "unknown"), 400),
        (submit(client, image=b"bad image"), 400),
        (submit(client, image=bytes(MAX_IMAGE_BYTES + 1)), 413),
        (submit(client, image=bytes(MAX_BODY_BYTES + 1)), 413),
        (submit(client, image=encode(np.zeros((2, 4097), np.uint8))), 413),
    ]
    for response, code in responses:
        assert response.status_code == code
        assert isinstance(response.json()["detail"], str)


def test_device_fallback_records_reason(client, monkeypatch):
    monkeypatch.setattr(registry, "deep_runtime",
                        lambda: (fake_torch(False, True), None, SimpleNamespace(COCO_V1="weights")))
    monkeypatch.setattr(registry, "device_candidates", lambda _torch: iter(("mps", "cpu")))
    monkeypatch.setattr(registry, "device_failure",
                        lambda _torch, device, error: device == "mps" and "not implemented" in str(error))
    monkeypatch.setattr(service.faster_rcnn, "load_model", lambda *args: ("model", Lock()))

    def detect(image, params, definition, weights, model, device, started, decode_ms):
        if device == "mps":
            raise RuntimeError("not implemented for 'mps'")
        return {"algorithm": definition.id, "backend": device, "detections": [], "artifacts": {}}

    monkeypatch.setattr(service.faster_rcnn, "detect", detect)
    result = submit(client, "fasterrcnn_resnet50_fpn_v2").json()
    assert result["backend"] == "cpu"
    assert "mps" in result["deviceFallback"] and "已回退" in result["deviceFallback"]


def test_unrelated_runtime_error_is_not_retried(client, monkeypatch):
    monkeypatch.setattr(registry, "deep_runtime",
                        lambda: (fake_torch(False, True), None, SimpleNamespace(COCO_V1="weights")))
    monkeypatch.setattr(registry, "device_candidates", lambda _torch: iter(("mps", "cpu")))
    monkeypatch.setattr(registry, "device_failure", lambda *args: False)
    monkeypatch.setattr(service.faster_rcnn, "load_model", lambda *args: ("model", Lock()))
    attempts = []

    def detect(*args):
        attempts.append(args[5])
        raise RuntimeError("matrix shape mismatch")

    monkeypatch.setattr(service.faster_rcnn, "detect", detect)
    response = submit(client, "fasterrcnn_resnet50_fpn_v2")
    assert response.status_code == 500
    assert response.json() == {"detail": "目标检测失败，请重试"}
    assert attempts == ["mps"]


def test_detection_samples_are_fetchable(client):
    entries = client.get("/api/detection/samples").json()
    assert len(entries) >= 3
    for entry in entries:
        assert entry["url"] == "/api/detection/samples/" + entry["filename"]
        assert entry["objects"]
        image = client.get(entry["url"])
        assert image.status_code == 200 and image.headers["content-type"].startswith("image/")
    assert client.get("/api/detection/samples/manifest.json").status_code == 404
    assert client.get("/api/detection/samples/../manifest.json").status_code == 404


def test_sliding_window_request_returns_real_artifacts(client, sample_image):
    response = submit(client, "sliding_window_hog", '{"scoreThreshold":0.5}', image=encode(sample_image))
    assert response.status_code == 200
    result = response.json()
    assert result["backend"] == "cpu"
    assert set(result["artifacts"]) == {"pyramid", "windows", "hog", "scores", "nms", "overlay"}
    assert result["artifacts"]["pyramid"]["levels"]
    assert set(result["timingMs"]) == {"decodeMs", "preprocessMs", "inferenceMs", "postprocessMs", "totalMs"}
    assert all(0 <= value <= result["timingMs"]["totalMs"] for value in result["timingMs"].values())
    assert result["artifacts"]["overlay"]["imageBase64"].startswith("iVBOR")
    assert result["artifacts"]["nms"]["beforeImageBase64"].startswith("iVBOR")
    assert result["artifacts"]["nms"]["afterImageBase64"].startswith("iVBOR")
