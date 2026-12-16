from base64 import b64decode

import cv2
import numpy as np
import pytest

from segmentation import deeplab, lraspp, registry, semantic, service

ASTRONAUT = "samples/segmentation/astronaut.png"
CHELSEA = "samples/segmentation/chelsea.png"


def run(algorithm, path=CHELSEA):
    image = cv2.imread(path)
    assert image is not None
    return service.detect_deep(algorithm, image, registry.METHODS[algorithm], 0.0, 1.0), image


def decode(base64_image, flags=cv2.IMREAD_GRAYSCALE):
    image = cv2.imdecode(np.frombuffer(b64decode(base64_image), np.uint8), flags)
    assert image is not None
    return image


def assert_mask_matches_model(module, algorithm, image, result):
    torch, segmentation, weights_enums = registry.deep_runtime()
    weights = weights_enums[algorithm].COCO_WITH_VOC_LABELS_V1
    path = registry.model_path(registry.METHODS[algorithm])
    model, _ = module.load_model(segmentation, registry.METHODS[algorithm], path, "cpu")
    tensor, _ = semantic.preprocess(image, weights)
    with torch.inference_mode():
        output = model(tensor.unsqueeze(0))
    logits = semantic.output_logits(output)
    argmax = logits.argmax(dim=1)[0].to(torch.uint8).cpu().numpy()
    expected = cv2.resize(argmax, (image.shape[1], image.shape[0]), interpolation=cv2.INTER_NEAREST)
    index_map = decode(result["artifacts"]["semantic"]["indexMapBase64"])
    assert np.array_equal(index_map, expected)


def test_deeplab_artifacts_branches_and_mask(deep_weights_ready):
    result, image = run("deeplabv3_resnet50", ASTRONAUT)
    assert result["backend"] == "cpu"
    assert set(result["artifacts"]) == {"preprocess", "backbone", "aspp", "projection", "logits", "semantic", "edge"}
    backbone = result["artifacts"]["backbone"]["stages"]
    assert [stage["id"] for stage in backbone] == ["layer1", "layer2", "layer3", "layer4"]
    assert [stage["shape"][0] for stage in backbone] == [256, 512, 1024, 2048]
    branches = result["artifacts"]["aspp"]["branches"]
    assert len(branches) == 5
    assert all(branch["shape"][0] == 256 for branch in branches)
    assert branches[0]["shape"][1] >= 32
    assert all(item["shape"][1] == branches[0]["shape"][1] for item in branches)
    assert result["artifacts"]["projection"]["shape"][0] == 256
    logits = result["artifacts"]["logits"]
    assert logits["classCount"] == 21 and logits["shape"][1] == 21
    assert logits["topClasses"]

    mask = result["artifacts"]["semantic"]
    assert mask["kind"] == "semantic"
    assert len(mask["classes"]) == 21
    assert mask["classes"][0]["index"] == 0 and mask["classes"][0]["label"] == "background"
    assert sum(item["share"] for item in mask["classes"]) == pytest.approx(1.0)
    assert result["foregroundShare"] == pytest.approx(1 - mask["classes"][0]["share"])
    person = next(item for item in mask["classes"] if item["label"] == "person")
    assert person["share"] > 0.2
    assert set(mask["classMasks"]) == {str(item["index"]) for item in mask["classes"] if item["pixelCount"] > 0}
    index_map = decode(mask["indexMapBase64"])
    assert index_map.shape == image.shape[:2]
    assert int(index_map.max()) < 21
    assert mask["edgesBase64"].startswith("iVBOR")
    assert mask["previewWidth"] <= 960 and mask["previewHeight"] <= 960
    assert_mask_matches_model(deeplab, "deeplabv3_resnet50", image, result)


def test_lraspp_low_high_gate_fusion_and_mask(deep_weights_ready):
    result, image = run("lraspp_mobilenet_v3_large", ASTRONAUT)
    assert result["backend"] == "cpu"
    assert set(result["artifacts"]) == {
        "preprocess", "backbone", "gate", "highScores", "lowScores", "fusion", "logits", "semantic", "edge",
    }
    backbone = result["artifacts"]["backbone"]["stages"]
    assert [stage["id"] for stage in backbone] == ["low", "high"]
    assert backbone[0]["shape"][0] == 40 and backbone[1]["shape"][0] == 960
    assert backbone[0]["shape"][2] > backbone[1]["shape"][2]
    gate = result["artifacts"]["gate"]
    assert gate["shape"] == [128, 1, 1]
    assert len(gate["values"]) == 128
    assert all(0 <= value <= 1 for value in gate["values"])
    assert result["artifacts"]["highScores"]["shape"][0] == 21
    assert result["artifacts"]["lowScores"]["shape"][0] == 21
    assert result["artifacts"]["fusion"]["shape"][0] == 21
    logits = result["artifacts"]["logits"]
    assert logits["classCount"] == 21
    mask = result["artifacts"]["semantic"]
    assert len(mask["classes"]) == 21
    index_map = decode(mask["indexMapBase64"])
    assert index_map.shape == image.shape[:2]
    person = next(item for item in mask["classes"] if item["label"] == "person")
    assert person["share"] > 0.2
    assert sum(item["share"] for item in mask["classes"]) == pytest.approx(1.0)
    assert_mask_matches_model(lraspp, "lraspp_mobilenet_v3_large", image, result)


def test_lraspp_handles_smaller_image_and_reports_shares(deep_weights_ready):
    result, image = run("lraspp_mobilenet_v3_large", CHELSEA)
    assert result["input"] == {"width": image.shape[1], "height": image.shape[0]}
    assert result["foregroundShare"] > 0
    mask = result["artifacts"]["semantic"]
    assert mask["allBackground"] is False
    assert result["message"] is None
    assert all(0 <= item["share"] <= 1 for item in mask["classes"])
    assert mask["previewWidth"] <= 960 and mask["previewHeight"] <= 960


@pytest.mark.parametrize("device", ["cpu", "cuda", "mps"])
def test_synchronize_selected_device(device):
    from unittest.mock import Mock, call

    runtime = Mock()
    semantic.synchronize(runtime, device)
    assert runtime.mock_calls == {"cpu": [], "cuda": [call.cuda.synchronize()], "mps": [call.mps.synchronize()]}[device]


@pytest.mark.parametrize("algorithm", ["deeplabv3_resnet50", "lraspp_mobilenet_v3_large"])
def test_forward_timing_boundaries(algorithm, deep_weights_ready, monkeypatch):
    events = []
    monkeypatch.setattr(semantic, "synchronize", lambda *_: events.append("sync"))
    for name in ("preprocess", "output_logits", "mask_payload"):
        def record(*args, key=name, original=getattr(semantic, name), **kwargs):
            events.append(key)
            return original(*args, **kwargs)
        monkeypatch.setattr(semantic, name, record)
    result, _ = run(algorithm)
    assert events == ["preprocess", "sync", "output_logits", "sync", "mask_payload"]
    assert result["timingMs"]["inferenceMs"] > 0


@pytest.mark.parametrize("algorithm", ["deeplabv3_resnet50", "lraspp_mobilenet_v3_large"])
@pytest.mark.parametrize("shape", [(4096, 64), (64, 4096)])
def test_extreme_ratio_before_model_or_resize(algorithm, shape, monkeypatch, deep_weights_ready):
    import torchvision.transforms.functional as functional
    from fastapi import HTTPException

    def unexpected(*args, **kwargs):
        pytest.fail("超限图像不应加载模型或缩放")

    monkeypatch.setattr(functional, "resize", unexpected)
    monkeypatch.setattr(deeplab, "load_model", unexpected)
    monkeypatch.setattr(lraspp, "load_model", unexpected)
    with pytest.raises(HTTPException) as error:
        service.detect_deep(algorithm, np.zeros((*shape, 3), np.uint8), registry.METHODS[algorithm], 0., 0.)
    assert error.value.status_code == 413 and "8192" in error.value.detail


@pytest.mark.parametrize("module,algorithm", [(deeplab, "deeplabv3_resnet50"), (lraspp, "lraspp_mobilenet_v3_large")])
def test_semantic_head_reconstruction(module, algorithm, deep_weights_ready):
    torch, segmentation, enums = registry.deep_runtime()
    definition = registry.METHODS[algorithm]
    model, _ = module.load_model(segmentation, definition, registry.model_path(definition), "cpu")
    tensor, _ = semantic.preprocess(cv2.imread(CHELSEA), enums[algorithm].COCO_WITH_VOC_LABELS_V1)
    head = model.classifier
    with torch.inference_mode():
        x = tensor.unsqueeze(0)
        features = model.backbone(x)
        if module is deeplab:
            projected = head[0](features["out"])
            assert projected.shape[1] == 256
            scores = projected
            for layer in list(head.children())[1:]:
                scores = layer(scores)
        else:
            high, low = features["high"], features["low"]
            gate = head.scale(high)
            assert gate.shape == (1, 128, 1, 1)
            weighted = head.cbr(high) * gate
            up = torch.nn.functional.interpolate(weighted, low.shape[-2:], mode="bilinear", align_corners=False)
            scores = head.low_classifier(low) + head.high_classifier(up)
            torch.testing.assert_close(scores, head(features))
        assert scores.shape[1] == 21
        logits = torch.nn.functional.interpolate(scores, x.shape[-2:], mode="bilinear", align_corners=False)
        torch.testing.assert_close(logits, model(x)["out"])
