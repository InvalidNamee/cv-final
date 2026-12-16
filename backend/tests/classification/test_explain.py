import base64
from concurrent.futures import ThreadPoolExecutor
from threading import Lock

import cv2
import numpy as np
import pytest
from fastapi import HTTPException

from classification import explain, registry, service


SHAPES = {
    "resnet18": [(64, 112, 112), (64, 56, 56), (128, 28, 28), (256, 14, 14), (512, 7, 7)],
    "mobilenet_v3_large": [(16, 112, 112), (24, 56, 56), (40, 28, 28), (112, 14, 14), (960, 7, 7)],
    "vit_b_16": [(768, 14, 14)] * 5,
    "alexnet": [(64, 55, 55), (192, 27, 27), (384, 13, 13), (256, 13, 13), (256, 13, 13)],
    "vgg16": [(64, 112, 112), (128, 56, 56), (256, 28, 28), (512, 14, 14), (512, 14, 14)],
    "googlenet": [(64, 112, 112), (480, 28, 28), (512, 14, 14), (832, 14, 14), (1024, 7, 7)],
}
VECTORS = {"resnet18": 512, "mobilenet_v3_large": 960, "vit_b_16": 768, "alexnet": 9216, "vgg16": 25088, "googlenet": 1024}
DETAIL_NODE_COUNTS = {
    "googlenet": 79,
    "alexnet": 8,
    "vgg16": 18,
    "resnet18": 29,
    "mobilenet_v3_large": 69,
    "vit_b_16": 61,
}


@pytest.fixture(scope="module")
def runtime():
    pytest.importorskip("torch")
    pytest.importorskip("torchvision")
    torch, models, functional = registry.classification_runtime()
    previous = torch.get_num_threads()
    torch.set_num_threads(2)
    yield torch, models, functional
    torch.set_num_threads(previous)


def decode_png(encoded):
    data = base64.b64decode(encoded, validate=True)
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)


def sample_image(width=140, height=72):
    y, x = np.indices((height, width))
    return np.stack((7 * x + y, 5 * y, x + y + 35), axis=-1).astype(np.uint8)


@pytest.mark.parametrize("algorithm", list(registry.MODELS))
def test_preprocess_matches_official_tensor_and_same_crop_stats(runtime, algorithm):
    torch, models, functional = runtime
    transform = models.get_model_weights(algorithm).IMAGENET1K_V1.transforms()
    image = sample_image()
    tensor, crop_bgr, details = explain.preprocess_image(image, torch, functional, transform)
    rgb = torch.from_numpy(image[:, :, ::-1].copy()).permute(2, 0, 1)
    torch.testing.assert_close(tensor, transform(rgb).unsqueeze(0), rtol=0, atol=0)

    crop = decode_png(details["cropImageBase64"])
    np.testing.assert_array_equal(crop, crop_bgr)
    assert crop.shape == (224, 224, 3)
    assert details["tensorShape"] == [1, 3, 224, 224]
    for i, channel in enumerate("RGB"):
        raw = crop[:, :, 2 - i] / 255
        normalized = tensor[0, i].numpy()
        np.testing.assert_allclose(raw, normalized * transform.std[i] + transform.mean[i], atol=1e-7)
        for key, values in (("rawStats", raw), ("normalizedStats", normalized)):
            assert details[key][channel] == pytest.approx({
                "min": values.min(), "max": values.max(), "mean": values.mean(), "std": values.std(),
            }, abs=1e-7)


def test_extreme_aspect_rejected_before_resize(runtime, monkeypatch):
    torch, models, functional = runtime

    def fail(*args, **kwargs):
        pytest.fail("极端长宽比的图像不应进入缩放")

    monkeypatch.setattr(functional, "resize", fail)
    with pytest.raises(HTTPException) as error:
        explain.preprocess_image(sample_image(100, 2), torch, functional, models.ResNet18_Weights.DEFAULT.transforms())
    assert error.value.status_code == 413


@pytest.mark.parametrize("algorithm", list(registry.MODELS))
def test_stage_shapes_grad_cam_target_and_concurrent_hook_isolation(runtime, algorithm, monkeypatch):
    torch, models, functional = runtime
    definition = registry.MODELS[algorithm]
    torch.manual_seed(123)
    kwargs = definition.model_kwargs or {}
    # Re-enable VGG initialization here to test class-dependent gradients without local weights.
    if algorithm == "vgg16":
        kwargs = kwargs | {"init_weights": True}
    model = models.get_model(algorithm, weights=None, **kwargs).eval().requires_grad_(False)
    if algorithm == "vit_b_16":
        # torchvision initializes the untrained head to zero.
        torch.nn.init.normal_(model.heads.head.weight, std=0.02)
    if algorithm == "googlenet":
        # Exercise a positive and a negative target signal on the untrained activation.
        model.fc.weight[281].fill_(0.01)
        model.fc.weight[504].fill_(-0.01)
    tensor, crop, _ = explain.preprocess_image(
        sample_image(), torch, functional, models.get_model_weights(algorithm).IMAGENET1K_V1.transforms(),
    )
    lock = Lock()
    monkeypatch.setattr(registry, "model_on_device", lambda *args: (model, lock))
    monkeypatch.setattr(service, "device_candidates", lambda _: ("cpu",))

    def infer(target):
        params = service.DEFAULT_PARAMS | {"targetClassIndex": target}
        device, *result = service.predict(torch, models, algorithm, definition, tensor, crop, params)
        assert device == "cpu"
        return result

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(infer, [281, 504])
    for target, result in zip((281, 504), (first, second), strict=True):
        rows, maps, cam, inference_ms, explain_ms, fallback = result
        assert fallback is None
        assert len(rows) == 5 and inference_ms >= 0 and explain_ms >= 0
        for stage, expected, registered in zip(maps["stages"], SHAPES[algorithm], definition.stages, strict=True):
            assert stage["shape"] == [1, *expected]
            assert stage["layerName"] == registered.layerName
            assert decode_png(stage["meanMapBase64"]).shape == (112, 112, 3)
            assert decode_png(stage["topChannelsBase64"]).shape == (226, 226, 3)
            assert len(set(stage["topChannelIndices"])) == 4
            assert all(0 <= i < expected[0] for i in stage["topChannelIndices"])
            stats = stage["activationSummary"]
            assert stats["min"] <= stats["mean"] <= stats["max"]
            assert stats["std"] >= 0 and 0 <= stats["activeRatio"] <= 1
        assert set(maps["detailNodes"]) == {node.id for node in definition.detail_nodes}
        assert len(maps["detailNodes"]) == DETAIL_NODE_COUNTS[algorithm]
        for registered in definition.detail_nodes:
            detail = maps["detailNodes"][registered.id]
            assert detail["id"] == registered.id
            assert detail["layerName"] == registered.layerName
            assert len(detail["shape"]) == 4 and detail["shape"][0] == 1
            assert decode_png(detail["meanMapBase64"]).shape == (112, 112, 3)
            assert decode_png(detail["topChannelsBase64"]).shape == (226, 226, 3)
            stats = detail["activationSummary"]
            assert stats["min"] <= stats["mean"] <= stats["max"]
            assert stats["std"] >= 0 and 0 <= stats["activeRatio"] <= 1
        assert maps["globalFeature"]["shape"] == [1, VECTORS[algorithm]]
        assert maps["globalFeature"]["layerName"] == definition.global_layer
        assert maps["globalFeature"]["l2Norm"] > 0
        bins = maps["globalFeature"]["activationBins"]
        assert len(bins) == 24 and max(bins) == 1.0 and all(0.0 <= b <= 1.0 for b in bins)
        hist_range = maps["globalFeature"]["histRange"]
        assert len(hist_range) == 2 and hist_range[0] <= hist_range[1]
        assert cam["targetClassIndex"] == target
        assert cam["layerName"] == definition.grad_cam_layer
        assert decode_png(cam["heatmapBase64"]).shape == (224, 224, 3)
        assert decode_png(cam["overlayBase64"]).shape == (224, 224, 3)
    assert first[2]["heatmapBase64"] != second[2]["heatmapBase64"]
    assert all(not layer._forward_hooks for layer in model.modules())
    assert all(p.grad is None and not p.requires_grad for p in model.parameters())


def test_grad_cam_zero_gradient_has_uniform_heatmap(runtime):
    torch, _, _ = runtime
    activation = torch.ones((1, 4, 7, 7), requires_grad=True)
    logits = (activation.sum() * 0).reshape(1, 1)
    crop = np.zeros((224, 224, 3), dtype=np.uint8)
    result = explain.grad_cam(torch, registry.MODELS["resnet18"], activation, logits, 0, crop)
    heat = decode_png(result["heatmapBase64"])
    expected = cv2.applyColorMap(np.zeros((224, 224), dtype=np.uint8), cv2.COLORMAP_JET)
    np.testing.assert_array_equal(heat, expected)


def test_hooks_removed_if_forward_or_later_hook_registration_fails(runtime):
    torch, _, _ = runtime
    model = torch.nn.Sequential(torch.nn.Identity())
    with pytest.raises(RuntimeError, match="forward failed"):
        with explain.capture_outputs(model, ["0"]) as recorded:
            model(torch.zeros(1))
            assert list(recorded) == ["0"]
            raise RuntimeError("forward failed")
    assert recorded == {} and not model[0]._forward_hooks
    with pytest.raises(AttributeError):
        with explain.capture_outputs(model, ["0", "missing"]):
            pytest.fail("不应进入前向")
    assert not model[0]._forward_hooks


def test_vit_residual_inputs_match_same_forward(runtime):
    torch, models, functional = runtime
    model = models.vit_b_16(weights=None).eval().requires_grad_(False)
    torch.nn.init.normal_(model.heads.head.weight, std=0.02)
    definition = registry.MODELS["vit_b_16"]
    x, crop, _ = explain.preprocess_image(sample_image(), torch, functional, models.ViT_B_16_Weights.DEFAULT.transforms())
    with torch.inference_mode():
        expected = model(x)[0].softmax(-1).topk(5)
    observed = {}
    handles = []
    def record(key):
        def save(_module, inputs):
            observed[key] = inputs[0].detach()
        return save
    handles.append(model.encoder.layers[0].register_forward_pre_hook(record("tokens")))
    for i, block in enumerate(model.encoder.layers, 1):
        handles.append(block.ln_2.register_forward_pre_hook(record(f"enc{i}_add1")))
    calls = []
    handles.append(model.register_forward_hook(lambda *_: calls.append(1)))
    try:
        rows, maps, *_ = service.run_inference(torch, model, definition, "cpu", x, crop,
                                              service.DEFAULT_PARAMS | {"includeGradCam": False, "includeFeatureMaps": True})
    finally:
        for handle in handles:
            handle.remove()
    assert calls == [1] and len(maps["detailNodes"]) == 61
    assert not any(layer._forward_pre_hooks or layer._forward_hooks for layer in model.modules())
    assert [row[0] for row in rows] == expected.indices.tolist()
    assert [row[2] for row in rows] == pytest.approx(expected.values.tolist())
    assert set(maps["residualInputs"]) == set(observed)
    for key, value in observed.items():
        summary = maps["residualInputs"][key]
        assert summary["sequenceShape"] == [1, 197, 768]
        assert summary["shape"] == [1, 768, 14, 14]
        reference = explain.stage_summary(torch, definition, definition.detail_nodes[0], value)
        assert summary["meanMapBase64"] == reference["meanMapBase64"]
        assert summary["activationSummary"] == reference["activationSummary"]
