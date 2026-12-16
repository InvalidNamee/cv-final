import cv2
import numpy as np
import pytest

from detection import explain, faster_rcnn as fr, registry, service, traditional


@pytest.mark.parametrize("x,y", [(-8, 0), (8, 0), (0, -8), (0, 8)])
def test_padded_hog_crop(x, y):
    image = np.arange(128 * 64 * 3, dtype=np.uint8).reshape(128, 64, 3)
    crop = traditional._hog_crop(image, x, y)
    expected = np.pad(image, ((8, 8), (8, 8), (0, 0)), mode="reflect")
    np.testing.assert_array_equal(crop, expected[y+8:y+136, x+8:x+72])


def test_minimum_hog_window():
    image = np.zeros((128, 64, 3), np.uint8)
    params = service.request_params("sliding_window_hog", {"winStride": 8})
    result = traditional.sliding_window_hog(image, params, 0, 0)
    hog = result["artifacts"]["hog"]
    assert hog["descriptorLength"] == 3780 and np.isfinite(hog["histogram"]).all()
    x, y, w, h = hog["box"]
    assert 0 <= x < x+w <= 64 and 0 <= y < y+h <= 128


def test_sparse_softmax_and_strict_threshold():
    import torch

    logits = torch.tensor([[0., 0., 0., 0.], [4., 1., 0., 2.], [0., 1., 2., 4.]])
    cls, _ = fr._head_artifacts(logits, torch.zeros(3, 16), ["__background__", "a", "N/A", "b"], [1, 3], .25)
    expected = logits.softmax(-1)[:, [1, 3]]
    assert cls["positiveCount"] == 1
    assert cls["topScores"][0]["classIndex"] == 1
    assert cls["topScores"][0]["proposalIndex"] == 2
    assert [s["score"] for s in cls["topScores"]] == pytest.approx(
        expected.flatten().sort(descending=True).values.tolist(), abs=.000051)


def test_regression_uses_original_class_column():
    import torch

    _, reg = fr._head_artifacts(torch.tensor([[0., 1., 0., 3.]]), torch.arange(16.).reshape(1, 16),
                                ["__background__", "a", "N/A", "b"], [1, 3], .5)
    assert reg["sample"] == [[12, 13, 14, 15], [4, 5, 6, 7]]
    assert reg["sources"][0]["label"] == "b"


def test_global_objectness():
    import torch

    levels = [torch.zeros(1, 3, 1, 80), torch.ones(1, 3, 1, 5)]
    levels[0][0, 2, 0, 78] = 5
    assert fr._top_objectness(levels) == pytest.approx([.9933] + [.7311]*11, abs=.00005)


@pytest.fixture
def captured_run(monkeypatch, deep_weights_ready):
    from torchvision.ops import boxes
    from torchvision.models.detection.transform import resize_boxes

    calls = []
    original = boxes.batched_nms
    hooks = fr._capture_hooks
    image = cv2.imread("samples/detection/chelsea.png")
    captured = {}

    def record(model):
        data, handles = hooks(model)
        captured["data"] = data
        return data, handles

    def nms(b, scores, labels, threshold):
        keep = original(b, scores, labels, threshold)
        calls.append((b, scores, labels, keep))
        return keep

    monkeypatch.setattr(fr, "_capture_hooks", record)
    monkeypatch.setattr(boxes, "batched_nms", nms)
    algorithm = "fasterrcnn_resnet50_fpn_v2"

    def run(threshold):
        calls.clear()
        if threshold == .95:
            image.fill(0)
        params = service.request_params(algorithm, {"scoreThreshold": threshold, "maxDetections": 1})
        result = service.detect_deep(algorithm, image, params, registry.METHODS[algorithm], 0., 0.)
        data = captured["data"]
        size = data["transform"][0].image_sizes[0]

        def restored(tensor):
            return resize_boxes(tensor, size, image.shape[:2]).cpu().numpy()

        # Torchvision 先做 RPN NMS，再做 RoI NMS。
        b, scores, labels, keep = calls[1]
        replay = calls[2]
        for actual, expected in zip(replay, (b, scores, labels, keep), strict=True):
            np.testing.assert_allclose(actual.cpu().numpy(), expected.cpu().numpy(), atol=1e-5)
        return result["artifacts"], restored(data["rpn"][0][0]), restored(b), keep.tolist(), image
    return run


def preview(image, boxes):
    return explain.draw_candidates(image, [[x, y, u - x, v - y] for x, y, u, v in boxes])["imageBase64"]


def test_rpn_original_coordinates(captured_run):
    data, boxes, _, _, image = captured_run(.5)
    shown = boxes[:fr.MAX_PROPOSAL_PREVIEW]
    np.testing.assert_allclose(data["rpn"]["boxes"], shown, atol=.0001)
    assert data["rpn"]["imageBase64"] == preview(image, shown)


@pytest.mark.parametrize("threshold", [.05, .95])
def test_roi_nms_inputs(captured_run, threshold):
    data, _, boxes, keep, image = captured_run(threshold)
    nms = data["nms"]
    assert nms["before"] == len(boxes)
    assert nms["keptIndices"] == keep
    assert nms["after"] == min(1, len(keep))
    assert nms["beforeImageBase64"] == preview(image, boxes[:fr.MAX_PROPOSAL_PREVIEW])
    if threshold < .95:
        assert len(keep) > 1
    else:
        assert not keep
