from base64 import b64decode

import cv2
import numpy as np
import pytest

from detection import registry, service

CHELSEA = "samples/detection/chelsea.png"


def run(algorithm, params, path=CHELSEA):
    image = cv2.imread(path)
    assert image is not None
    values = service.request_params(algorithm, params)
    return service.detect_deep(algorithm, image, values, registry.METHODS[algorithm], 0.0, 1.0)


def decoded(base64_image):
    image = cv2.imdecode(np.frombuffer(b64decode(base64_image), np.uint8), cv2.IMREAD_COLOR)
    assert image is not None
    return image


def assert_boxes_match_list(result, detections):
    boxes = [entry["box"] for entry in detections]
    assert result["artifacts"]["overlay"]["boxes"] == boxes


def test_faster_rcnn_feature_pyramid_proposals_and_two_heads(deep_weights_ready):
    result = run("fasterrcnn_resnet50_fpn_v2", {"scoreThreshold": 0.5, "nmsThreshold": 0.5, "maxDetections": 5})
    assert result["backend"] == "cpu"
    assert set(result["artifacts"]) == {
        "preprocess", "backbone", "fpn", "rpn", "roi", "cls", "reg", "nms", "overlay",
    }
    assert result["detectionCount"] == len(result["detections"]) >= 1
    labels = {entry["label"] for entry in result["detections"]}
    assert "cat" in labels
    assert all(entry["labelZh"] == "猫" for entry in result["detections"] if entry["label"] == "cat")
    for entry in result["detections"]:
        x1, y1, x2, y2 = entry["box"]
        assert 0 <= x1 < x2 <= result["input"]["width"]
        assert 0 <= y1 < y2 <= result["input"]["height"]
        assert entry["score"] >= 0.5

    preprocess = result["artifacts"]["preprocess"]
    assert preprocess["tensorShape"][0] == 3
    assert preprocess["resizedShape"][0] == 1 and preprocess["resizedShape"][2] >= 800
    assert len(preprocess["mean"]) == 3 and len(preprocess["std"]) == 3
    assert decoded(preprocess["imageBase64"]).shape[0] > 0

    backbone = result["artifacts"]["backbone"]["stages"]
    assert [stage["id"] for stage in backbone] == ["layer1", "layer2", "layer3", "layer4"]
    assert [stage["shape"][0] for stage in backbone] == [256, 512, 1024, 2048]
    fpn = result["artifacts"]["fpn"]["levels"]
    assert len(fpn) == 5 and all(level["shape"][0] == 256 for level in fpn)
    assert [level["label"].split(" ")[0] for level in fpn] == ["P2", "P3", "P4", "P5", "P6"]
    assert [level["shape"][2] for level in fpn] == sorted((level["shape"][2] for level in fpn), reverse=True)

    rpn = result["artifacts"]["rpn"]
    assert rpn["proposalCount"] > 0 and rpn["anchorCount"] > 0
    assert rpn["anchorsPerLocation"] == [3, 3, 3, 3, 3]
    assert decoded(rpn["imageBase64"]).shape[0] > 0

    roi = result["artifacts"]["roi"]
    assert roi["pooledShape"][1:] == [256, 7, 7]
    assert roi["proposalCount"] == rpn["proposalCount"]
    assert roi["summary"]["shape"] == [256, 7, 7]

    cls = result["artifacts"]["cls"]
    assert cls["classCount"] == 80 and cls["proposalCount"] == rpn["proposalCount"]
    assert cls["topScores"] and all(entry["score"] <= 1 for entry in cls["topScores"])
    reg = result["artifacts"]["reg"]
    assert reg["proposalCount"] == rpn["proposalCount"]
    assert len(reg["sample"][0]) == 4

    nms = result["artifacts"]["nms"]
    assert nms["before"] >= len(nms["keptIndices"]) >= nms["after"] and nms["after"] == result["detectionCount"]
    assert decoded(nms["beforeImageBase64"]).shape[0] > 0
    assert_boxes_match_list(result, result["detections"])


def test_faster_rcnn_three_filters_change_output(deep_weights_ready):
    default = run("fasterrcnn_resnet50_fpn_v2", {})
    limited = run("fasterrcnn_resnet50_fpn_v2", {"maxDetections": 1})
    strict = run("fasterrcnn_resnet50_fpn_v2", {"scoreThreshold": 0.95})
    assert len(limited["detections"]) <= 1
    assert all(entry["score"] >= 0.95 for entry in strict["detections"])
    assert len(default["detections"]) >= len(limited["detections"])
    assert strict["artifacts"]["nms"]["scoreThreshold"] == 0.95
    assert limited["params"]["maxDetections"] == 1


def test_yolov8n_three_scale_heads_and_letterbox_mapping(deep_weights_ready):
    result = run("yolov8n", {"scoreThreshold": 0.25, "nmsThreshold": 0.5, "maxDetections": 10})
    assert result["backend"] == "cpu"
    assert set(result["artifacts"]) == {
        "preprocess", "backbone", "topDown", "bottomUp", "heads", "nms", "overlay",
    }
    labels = {entry["label"] for entry in result["detections"]}
    assert "cat" in labels
    assert result["detectionCount"] >= 1

    height = result["input"]["height"]
    width = result["input"]["width"]
    for entry in result["detections"]:
        x1, y1, x2, y2 = entry["box"]
        assert 0 <= x1 < x2 <= width and 0 <= y1 < y2 <= height
        assert entry["score"] >= 0.25

    preprocess = result["artifacts"]["preprocess"]
    assert preprocess["inputShape"] == [640, 640]
    assert preprocess["scale"] == pytest.approx(min(640 / height, 640 / width))
    assert preprocess["pad"][0] >= 0 and preprocess["pad"][1] >= 0
    assert decoded(preprocess["imageBase64"]).shape[:2] == (640, 640)

    backbone = result["artifacts"]["backbone"]["stages"]
    assert [stage["id"] for stage in backbone] == [f"yolo-layer-{index}" for index in (0, 2, 4, 6, 8, 9)]
    assert backbone[-1]["shape"][0] == 256
    for key in ("topDown", "bottomUp"):
        assert len(result["artifacts"][key]["stages"]) == 2

    heads = result["artifacts"]["heads"]
    assert [entry["stride"] for entry in heads["scales"]] == [8, 16, 32]
    assert [entry["anchors"] for entry in heads["scales"]] == [6400, 1600, 400]
    assert all(len(entry["boxDistances"]) == 4 for entry in heads["scales"])
    assert heads["scales"][-1]["maxScore"] >= heads["scales"][0]["maxScore"]

    nms = result["artifacts"]["nms"]
    assert nms["before"] >= nms["after"] == result["detectionCount"]
    assert nms["iouThreshold"] == 0.5 and nms["scoreThreshold"] == 0.25
    assert_boxes_match_list(result, result["detections"])


def test_yolov8n_filters_limit_results(deep_weights_ready):
    default = run("yolov8n", {})
    limited = run("yolov8n", {"maxDetections": 1})
    strict = run("yolov8n", {"scoreThreshold": 0.9})
    assert len(limited["detections"]) <= 1
    assert all(entry["score"] >= 0.9 for entry in strict["detections"])
    assert len(default["detections"]) >= len(limited["detections"])


def test_empty_result_keeps_original_image_and_message(deep_weights_ready):
    result = run("yolov8n", {"scoreThreshold": 0.95})
    if result["detections"]:
        pytest.skip("该样例在 0.95 阈值下仍有检测框")
    assert result["empty"] is True
    assert result["artifacts"]["overlay"]["imageBase64"].startswith("iVBOR")
    assert "没有框通过分数阈值" in result["message"]


def test_yolo_top_candidate_keeps_original_coordinates(deep_weights_ready, monkeypatch):
    from detection import explain

    candidates = []
    draw = explain.draw_candidates

    def capture(image, boxes, **kwargs):
        candidates.extend(boxes)
        return draw(image, boxes, **kwargs)

    monkeypatch.setattr(explain, "draw_candidates", capture)
    result = run("yolov8n", {})
    x, y, width, height = candidates[0]
    assert [x, y, x + width, y + height] == pytest.approx(result["detections"][0]["box"], abs=0.01)


@pytest.mark.parametrize("algorithm", ["yolov8n", "fasterrcnn_resnet50_fpn_v2"])
def test_forward_timing_excludes_model_load_and_preview(algorithm, deep_weights_ready, monkeypatch):
    from detection import explain

    events = []
    draw = explain.feature_summary

    def preview(*args, **kwargs):
        events.append("preview")
        return draw(*args, **kwargs)

    monkeypatch.setattr(registry, "synchronize", lambda *_: events.append("sync"))
    monkeypatch.setattr(explain, "feature_summary", preview)
    result = run(algorithm, {})
    assert events[:3] == ["sync", "sync", "preview"]
    assert events.count("sync") == 2
    assert result["timingMs"]["inferenceMs"] > 0


@pytest.mark.parametrize("device", ["cuda", "mps", "cpu"])
def test_timing_synchronizes_only_selected_accelerator(device):
    from unittest.mock import Mock, call

    runtime = Mock()
    registry.synchronize(runtime, device)
    expected = {"cuda": [call.cuda.synchronize()], "mps": [call.mps.synchronize()], "cpu": []}
    assert runtime.mock_calls == expected[device]
