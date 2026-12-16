import json
from base64 import b64decode
from dataclasses import replace
from hashlib import sha256
from threading import Lock
from types import SimpleNamespace
from unittest.mock import Mock

import cv2
import numpy as np
import pytest

from classification import registry, service, traditional
from processing import MAX_BODY_BYTES, MAX_IMAGE_BYTES


DEFAULT_IMAGE = np.indices((24, 48), dtype=np.uint8).sum(0).astype(np.uint8)


@pytest.fixture
def runtime():
    pytest.importorskip("torch")
    pytest.importorskip("torchvision")
    return registry.classification_runtime()


def encode(extension=".png", image=DEFAULT_IMAGE):
    ok, data = cv2.imencode(extension, image)
    assert ok
    return data.tobytes()


def submit(client, image=None, algorithm="resnet18", params="{}", filename="sample.png"):
    return client.post(
        "/api/classify", files={"image": (filename, encode() if image is None else image)},
        data={"algorithm": algorithm, "params": params},
    )


def fake_torch(cuda, mps):
    return SimpleNamespace(
        cuda=SimpleNamespace(is_available=lambda: cuda),
        backends=SimpleNamespace(mps=SimpleNamespace(is_available=lambda: mps)),
        OutOfMemoryError=type("OutOfMemoryError", (RuntimeError,), {}),
    )


def test_model_status_for_supported_runtime_and_partial_weights(client, tmp_path, monkeypatch):
    monkeypatch.setenv("CV_MODEL_DIR", str(tmp_path))
    monkeypatch.delenv("CV_CLASSIFIER_WEIGHTS", raising=False)
    monkeypatch.delenv("PYTORCH_ENABLE_MPS_FALLBACK", raising=False)
    monkeypatch.setattr(registry, "classification_runtime", lambda: (fake_torch(True, True), None, None))
    data = b"registered checkpoint"
    definitions = registry.MODELS.copy()
    definitions["resnet18"] = replace(definitions["resnet18"], sha256=sha256(data).hexdigest())
    monkeypatch.setattr(registry, "MODELS", definitions)
    (tmp_path / definitions["resnet18"].filename).write_bytes(data)
    (tmp_path / definitions["vit_b_16"].filename).write_bytes(b"corrupt")
    response = client.get("/api/classify/models")
    assert response.status_code == 200
    status = response.json()
    assert status["runtimeAvailable"] is True
    assert status["preferredDevice"] == "cuda"
    assert status["availableDevices"] == ["cuda", "mps", "cpu"]
    assert status["modelDir"] == str(tmp_path)
    methods = {m["id"]: m for m in status["models"] if m["paradigm"] == "deep"}
    assert list(methods) == list(definitions)
    assert methods["resnet18"]["weightReady"] is True
    assert not any(model["weightReady"] for key, model in methods.items() if key != "resnet18")
    for model in methods.values():
        definition = definitions[model["id"]]
        assert model["parameterCount"] == definition.parameter_count
        assert model["weightSha256"] == definition.sha256 and model["inputSize"] == 224
        assert model["weightPath"] == str(tmp_path / definition.filename)
        assert len(model["stages"]) == 5
        assert model["defaultParams"] == service.DEFAULT_PARAMS
        assert model["supportedParams"] == service.SUPPORTED_PARAMS

    monkeypatch.setenv("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    status = client.get("/api/classify/models").json()
    assert status["mpsFallbackEnabled"] is True and status["availableDevices"] == ["cuda", "cpu"]


def test_missing_dependencies_leave_health_available(client, monkeypatch, tmp_path):
    import sys

    monkeypatch.setitem(sys.modules, "torch", None)
    monkeypatch.setenv("CV_MODEL_DIR", str(tmp_path))
    monkeypatch.delenv("CV_CLASSIFIER_WEIGHTS", raising=False)
    response = client.get("/api/classify/models")
    assert response.status_code == 200
    assert response.json()["runtimeAvailable"] is False
    assert response.json()["preferredDevice"] is None
    assert response.json()["availableDevices"] == []
    assert submit(client).status_code == 503
    assert client.get("/api/health").json() == {"status": "ok"}



@pytest.mark.parametrize("algorithm,extension,filename", [
    ("resnet18", ".jpg", "photo.jpg"),
    ("mobilenet_v3_large", ".png", "photo.png"),
    ("vit_b_16", ".png", "video-frame.png"),
])
def test_model_dispatch_with_jpeg_png_and_video_frames(client, runtime, monkeypatch, algorithm, extension, filename):
    torch, models, _ = runtime
    logits = torch.zeros((1, 1000))
    logits[0, 281] = 6
    logits[0, 504] = 3

    def forward(tensor):
        assert torch.is_inference_mode_enabled()
        assert tensor.device.type == "cpu" and tensor.shape == (1, 3, 224, 224)
        return logits

    loaded = Mock(return_value=(forward, Lock()))
    monkeypatch.setattr(registry, "model_on_device", loaded)
    monkeypatch.setattr(service, "device_candidates", lambda _: ("cpu",))
    parameters = {"topK": 2, "includeFeatureMaps": False, "includeGradCam": False, "targetClassIndex": 0}
    response = submit(client, encode(extension), algorithm, json.dumps(parameters), filename)
    assert response.status_code == 200
    result = response.json()
    assert loaded.call_args.args[2] == algorithm
    assert result["backend"] == "cpu" and result["algorithm"] == algorithm
    assert result["params"] == parameters
    assert result["featureMaps"] is None and result["gradCam"] is None
    assert result["input"] == {"width": 48, "height": 24}
    assert result["preprocessing"]["tensorShape"] == [1, 3, 224, 224]
    entries = result["predictions"]
    assert [entry["classIndex"] for entry in entries] == [281, 504]
    labels = models.get_model_weights(algorithm).IMAGENET1K_V1.meta["categories"]
    assert [entry["label"] for entry in entries] == [labels[281], labels[504]]
    assert [entry["labelZh"] for entry in entries] == ["虎斑猫", "咖啡杯"]
    assert [entry["logit"] for entry in entries] == [6, 3]
    assert [entry["score"] for entry in entries] == pytest.approx(logits.softmax(dim=1)[0, [281, 504]].tolist())
    times = result["timingMs"]
    assert set(times) == {"decodeMs", "preprocessMs", "inferenceMs", "explainMs", "totalMs"}
    assert all(0 <= t <= times["totalMs"] for t in times.values())


def test_enabled_explanation_switches_independently(client, runtime, monkeypatch):
    torch, models, _ = runtime
    torch.manual_seed(42)
    model = models.resnet18(weights=None).eval().requires_grad_(False)
    monkeypatch.setattr(registry, "model_on_device", lambda *args: (model, Lock()))
    monkeypatch.setattr(service, "device_candidates", lambda _: ("cpu",))
    cases = [({}, True, True), ({"includeFeatureMaps": False}, False, True), ({"includeGradCam": False}, True, False)]
    for params, maps, cam in cases:
        response = submit(client, params=json.dumps(params))
        assert response.status_code == 200
        result = response.json()
        assert result["params"] == service.DEFAULT_PARAMS | params
        assert len(result["predictions"]) == 5
        assert (result["featureMaps"] is not None) == maps
        if maps:
            assert set(result["featureMaps"]["detailNodes"]) == {n.id for n in registry.MODELS["resnet18"].detail_nodes}
        assert (result["gradCam"] is not None) == cam
        if cam:
            best = result["predictions"][0]
            target = result["gradCam"]
            assert [target[key] for key in ("targetClassIndex", "targetLabel", "targetLabelZh")] == [
                best[key] for key in ("classIndex", "label", "labelZh")
            ]


@pytest.mark.parametrize("params", [
    '{"topK":0}', '{"topK":11}', '{"topK":true}', '{"topK":5.0}', '{"other":1}', '[]', '{',
    '{"includeFeatureMaps":1}', '{"includeGradCam":"false"}', '{"targetClassIndex":true}',
    '{"targetClassIndex":-1}', '{"targetClassIndex":1000}', '{"targetClassIndex":null}',
])
def test_bad_parameters(client, params):
    assert submit(client, params=params).status_code == 400


@pytest.mark.parametrize("count", [1, 10])
def test_top_k_boundaries(count):
    assert service.request_params("resnet18", {"topK": count})["topK"] == count


def test_invalid_uploads_and_limits(client):
    responses = [
        (client.post("/api/classify", json={}), 415),
        (client.post("/api/classify", files={"image": ("sample.png", encode())}), 400),
        (submit(client, algorithm="unknown"), 400),
        (submit(client, b"bad image"), 400),
        (submit(client, bytes(MAX_IMAGE_BYTES + 1)), 413),
        (submit(client, bytes(MAX_BODY_BYTES + 1)), 413),
        (submit(client, encode(image=np.zeros((2, 4097), np.uint8))), 413),
    ]
    for response, code in responses:
        assert response.status_code == code
        assert isinstance(response.json()["detail"], str)


def test_missing_weight_and_unrelated_error(client, runtime, monkeypatch, tmp_path):
    monkeypatch.setenv("CV_CLASSIFIER_WEIGHTS", str(tmp_path / "missing.pth"))
    monkeypatch.setattr(service, "device_candidates", lambda _: ("cpu",))
    assert submit(client).status_code == 503
    data = encode(image=np.zeros((2, 100), np.uint8))
    assert submit(client, data).status_code == 413
    fail = Mock(side_effect=RuntimeError("matrix shape mismatch"))
    monkeypatch.setattr(registry, "model_on_device", lambda *args: (None, Lock()))
    monkeypatch.setattr(service, "device_candidates", lambda _: ("cuda", "mps", "cpu"))
    monkeypatch.setattr(service, "run_inference", fail)
    response = submit(client)
    assert response.status_code == 500
    assert response.json() == {"detail": "图像分类失败，请重试"}
    fail.assert_called_once()


def test_incompatible_device_reruns_forward_and_explanations(client, runtime, monkeypatch):
    torch, _, _ = runtime
    monkeypatch.setattr(service, "device_candidates", lambda _: ("cuda", "mps", "cpu"))
    monkeypatch.setattr(registry, "model_on_device", lambda *args: (None, Lock()))
    attempts = []

    def run(actual_torch, model, definition, device, tensor, crop, params):
        attempts.append((device, params.copy()))
        assert actual_torch is torch
        assert params["includeGradCam"] and params["includeFeatureMaps"]
        if device == "cuda":
            raise RuntimeError("CUDA error: no kernel image is available")
        if device == "mps":
            raise torch.OutOfMemoryError("MPS backward memory")
        return [[504, 5.0, 0.95]], {"stages": ["from CPU"]}, {"targetClassIndex": 281}, 2.0, 4.0

    monkeypatch.setattr(service, "run_inference", run)
    response = submit(client, params='{"targetClassIndex":281}')
    assert response.status_code == 200
    result = response.json()
    assert [device for device, _ in attempts] == ["cuda", "mps", "cpu"]
    assert result["deviceFallback"] == "CUDA 设备不兼容，MPS 显存不足，已回退至 CPU"
    assert all(params["targetClassIndex"] == 281 for _, params in attempts)
    assert result["backend"] == "cpu"
    assert result["featureMaps"] == {"stages": ["from CPU"]}
    assert result["gradCam"]["targetLabelZh"] == "虎斑猫"


@pytest.mark.parametrize("algorithm", list(traditional.METHODS))
def test_traditional_models_available_without_torch(client, monkeypatch, traditional_assets, algorithm):
    import sys

    directory, manifest, image = traditional_assets
    monkeypatch.setenv("CV_MODEL_DIR", str(directory))
    monkeypatch.setitem(sys.modules, "torch", None)
    status = client.get("/api/classify/models").json()
    assert status["runtimeAvailable"] is False
    assert len(status["models"]) == 9
    catalog = {m["id"]: m for m in status["models"]}
    entry = catalog[algorithm]
    assert entry["availableDevices"] == ["cpu"] and entry["weightReady"] is True
    assert entry["valAccuracy"] == manifest["models"][algorithm]["valAccuracy"]
    assert len(entry["classes"]) == 10
    assert not catalog["vgg16"]["weightReady"]

    response = submit(client, image.read_bytes(), algorithm, '{"topK":3}')
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["params"] == {"topK": 3}
    assert result["paradigm"] == "traditional" and result["labelSpace"] == "imagenette-10"
    assert result["backend"] == "cpu"
    assert result["featureMaps"] is None and result["gradCam"] is None
    assert len(result["predictions"]) == 3 and all(entry["labelZh"] for entry in result["predictions"])
    artifacts = result["traditionalArtifacts"]
    assert artifacts["imageBase64"].startswith("iVBOR")
    for field in ("resizedImageBase64", *(["grayImageBase64"] if algorithm == "hog_svm" else [])):
        decoded = cv2.imdecode(np.frombuffer(b64decode(artifacts[field]), np.uint8), cv2.IMREAD_UNCHANGED)
        assert decoded is not None and decoded.shape[:2] == (128, 128)
    assert ("grayImageBase64" in artifacts) == (algorithm == "hog_svm")
    assert len(artifacts["decisionScores"]) == 10 and artifacts["histograms"]
    assert (artifacts["decisionPath"] is not None) == (algorithm == "lbp_color_tree")


def test_classification_sample_catalog_is_fetchable(client):
    entries = client.get("/api/classify/samples").json()
    assert len(entries) >= 5
    for entry in entries:
        image = client.get(entry["url"])
        assert image.status_code == 200 and image.headers["content-type"].startswith("image/")
    assert client.get("/api/classify/samples/manifest.json").status_code == 404
