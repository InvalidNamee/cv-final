from base64 import b64decode

import cv2
import numpy as np
import pytest

from detection import service, traditional


class FakeHog:
    """固定返回已知窗口位置与分数，用于验证坐标还原、阈值和抑制逻辑。"""

    points = ()
    scores = ()

    def __init__(self):
        pass

    def setSVMDetector(self, _detector):
        return None

    def detect(self, image, hitThreshold=-1.0, winStride=(8, 8), padding=(0, 0)):
        assert hitThreshold <= 0
        assert winStride[0] % 8 == 0
        return np.array(self.points, dtype=np.int32), np.array(self.scores, dtype=np.float32)

    def compute(self, crop):
        return np.arange(3780, dtype=np.float32)


@pytest.fixture
def fake_hog(monkeypatch):
    FakeHog.points = ()
    FakeHog.scores = ()
    monkeypatch.setattr(cv2, "HOGDescriptor", FakeHog)
    monkeypatch.setattr(cv2, "HOGDescriptor_getDefaultPeopleDetector", lambda: np.zeros(3781, np.float32))
    return FakeHog


def run_hog(image, monkeypatch, **params):
    values = service.request_params("sliding_window_hog", params)
    return traditional.sliding_window_hog(image, values, started=0.0, decode_ms=1.0)


def test_pyramid_restores_level_coordinates_to_original_image(fake_hog, monkeypatch):
    FakeHog.points = [(0, 0)]
    FakeHog.scores = [0.95]
    image = np.zeros((512, 512, 3), dtype=np.uint8)
    result = run_hog(image, monkeypatch, scale=2.0, scoreThreshold=0.5, nmsThreshold=0.9)
    levels = result["artifacts"]["pyramid"]["levels"]
    assert [level["scale"] for level in levels] == [1.0, 2.0, 4.0]
    assert result["detections"]
    boxes = sorted((tuple(int(value) for value in entry["box"]) for entry in result["detections"]))
    assert boxes == [(0, 0, 64, 128), (0, 0, 128, 256), (0, 0, 256, 512)]
    assert result["artifacts"]["pyramid"]["windowSize"] == [64, 128]
    assert result["artifacts"]["pyramid"]["scaleStep"] == 2.0


def test_score_threshold_filters_windows_and_keeps_representative_descriptor(fake_hog, monkeypatch):
    FakeHog.points = [(0, 0), (0, 0)]
    FakeHog.scores = [0.9, 0.2]
    image = np.zeros((128, 128, 3), dtype=np.uint8)
    result = run_hog(image, monkeypatch, scale=2.0, scoreThreshold=0.5, nmsThreshold=0.3)
    assert result["artifacts"]["scores"]["candidateCount"] == 1
    assert result["detections"][0]["score"] == pytest.approx(0.9)
    assert result["artifacts"]["scores"]["topScores"][0] == pytest.approx(0.9)
    hog = result["artifacts"]["hog"]
    assert hog["descriptorLength"] == 3780 and hog["blockCount"] == 105
    assert len(hog["histogram"]) == 9
    assert sum(hog["histogram"]) == pytest.approx(1.0)
    assert hog["windowImageBase64"].startswith("iVBOR")
    decoded = cv2.imdecode(np.frombuffer(b64decode(hog["windowImageBase64"]), np.uint8), cv2.IMREAD_COLOR)
    assert decoded.shape[:2] == (256, 128)


def test_nms_suppresses_overlapping_windows(fake_hog, monkeypatch):
    FakeHog.points = [(0, 0), (2, 3)]
    FakeHog.scores = [0.9, 0.8]
    image = np.zeros((128, 128, 3), dtype=np.uint8)
    result = run_hog(image, monkeypatch, scale=2.0, scoreThreshold=0.5, nmsThreshold=0.3)
    assert result["artifacts"]["nms"]["before"] == 2
    assert result["artifacts"]["nms"]["after"] == len(result["detections"]) == 1
    assert result["artifacts"]["nms"]["iouThreshold"] == 0.3
    assert result["artifacts"]["nms"]["beforeImageBase64"].startswith("iVBOR")
    assert result["artifacts"]["nms"]["afterImageBase64"].startswith("iVBOR")


def test_small_image_and_zero_detection_report_message(fake_hog, monkeypatch):
    small = np.zeros((100, 60, 3), dtype=np.uint8)
    result = run_hog(small, monkeypatch)
    assert "小于 HOG 行人窗口" in result["message"]
    assert result["empty"] is True and result["detections"] == []

    FakeHog.points = [(0, 0)]
    FakeHog.scores = [-0.4]
    image = np.zeros((256, 256, 3), dtype=np.uint8)
    result = run_hog(image, monkeypatch, scoreThreshold=0.5)
    assert result["empty"] is True
    assert "未保留行人框" in result["message"]
    assert result["artifacts"]["overlay"]["boxes"] == []


def test_large_image_is_processed_on_capped_work_scale(fake_hog, monkeypatch):
    FakeHog.points = ()
    FakeHog.scores = ()
    image = np.zeros((1000, 2000, 3), dtype=np.uint8)
    result = run_hog(image, monkeypatch)
    pyramid = result["artifacts"]["pyramid"]
    assert pyramid["workScale"] == pytest.approx(0.8)
    assert (pyramid["workWidth"], pyramid["workHeight"]) == (1600, 800)
    assert result["input"] == {"width": 2000, "height": 1000}


def test_win_stride_must_align_to_hog_block_stride():
    with pytest.raises(Exception) as error:
        service.request_params("sliding_window_hog", {"winStride": 20})
    assert "8 的倍数" in str(error.value)


def test_selective_search_presets_and_top_n(sample_image):
    fast = traditional.selective_search(
        sample_image, service.request_params("selective_search", {"strategy": "fast", "maxCandidates": 10}),
        started=0.0, decode_ms=1.0)
    quality = traditional.selective_search(
        sample_image, service.request_params("selective_search", {"strategy": "quality", "maxCandidates": 250}),
        started=0.0, decode_ms=1.0)

    assert fast["detections"] == [] and fast["detectionCount"] == 0
    assert fast["candidates"] is not None and fast["candidates"]["total"] >= 10
    assert fast["candidates"]["shown"] == 10 and len(fast["candidates"]["boxes"]) == 10
    assert fast["artifacts"]["segmentation"]["regionCount"] > 1
    assert fast["artifacts"]["segmentation"]["preset"]["kValues"] == [150, 300, 450]
    assert fast["artifacts"]["segmentation"]["preset"]["imageSpaces"] == ["HSV", "Lab"]
    assert quality["artifacts"]["segmentation"]["preset"]["kValues"] == [150, 300, 450, 600, 750]
    assert len(quality["artifacts"]["segmentation"]["preset"]["imageSpaces"]) == 5
    assert quality["candidates"]["shown"] == min(250, quality["candidates"]["total"])
    assert "颜色" in quality["artifacts"]["merge"]["strategies"]

    height, width = sample_image.shape[:2]
    for x, y, box_width, box_height in fast["candidates"]["boxes"]:
        assert 0 <= x < width and 0 <= y < height
        assert 0 < box_width <= width and 0 < box_height <= height
    for base64_image in (fast["artifacts"]["segmentation"]["imageBase64"],
                         fast["artifacts"]["candidates"]["imageBase64"],
                         fast["artifacts"]["overlay"]["imageBase64"]):
        assert cv2.imdecode(np.frombuffer(b64decode(base64_image), np.uint8), cv2.IMREAD_COLOR) is not None
    times = fast["timingMs"]
    assert times["inferenceMs"] > 0 and times["totalMs"] >= times["decodeMs"]
