from base64 import b64decode

import cv2
import numpy as np
import pytest

from segmentation import service, traditional


def decode(base64_image, flags=cv2.IMREAD_COLOR):
    image = cv2.imdecode(np.frombuffer(b64decode(base64_image), np.uint8), flags)
    assert image is not None
    return image


def run_threshold(image, mode="fixed", **params):
    values = service.request_params("threshold", {"mode": mode, **params})
    return traditional.threshold(image, values, 0.0, 1.0)


def bimodal_image():
    image = np.full((120, 200, 3), 30, dtype=np.uint8)
    cv2.rectangle(image, (100, 20), (180, 100), (220, 220, 220), -1)
    cv2.circle(image, (50, 70), 30, (190, 190, 190), -1)
    return image


def test_fixed_threshold_matches_opencv_binary_mask(sample_image):
    for threshold in (30, 90, 200):
        result = run_threshold(sample_image, "fixed", threshold=threshold)
        gray = cv2.cvtColor(sample_image, cv2.COLOR_BGR2GRAY)
        expected = cv2.threshold(gray, threshold, 255, cv2.THRESH_BINARY)[1]
        mask = decode(result["artifacts"]["mask"]["imageBase64"], cv2.IMREAD_GRAYSCALE)
        assert np.array_equal(mask, expected)
        assert result["artifacts"]["source"] == {"mode": "fixed", "kind": "fixed", "threshold": threshold}
        assert result["foregroundShare"] == pytest.approx(float((expected > 0).mean()))
        histogram = result["artifacts"]["gray"]["histogram"]
        assert len(histogram["counts"]) == 256
        assert sum(histogram["counts"]) == sample_image.shape[0] * sample_image.shape[1]
        for probe in result["artifacts"]["mask"]["probes"]:
            assert probe["threshold"] == threshold
            assert probe["foreground"] == (probe["gray"] > threshold)


def test_otsu_threshold_matches_opencv_and_exposes_variance_curve():
    image = bimodal_image()
    result = run_threshold(image, "otsu")
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    expected_threshold, expected_mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    source = result["artifacts"]["source"]
    mask = decode(result["artifacts"]["mask"]["imageBase64"], cv2.IMREAD_GRAYSCALE)
    assert np.array_equal(mask, expected_mask)
    assert source["threshold"] == int(round(expected_threshold))
    candidates = source["candidates"]
    assert len(candidates) > 100
    assert all(item["variance"] > 0 for item in candidates)
    best = max(candidates, key=lambda item: item["variance"])
    assert abs(best["threshold"] - source["threshold"]) <= 1
    assert source["varianceAtThreshold"] == max(candidates, key=lambda item: item["variance"])["variance"]


def test_adaptive_threshold_map_reproduces_mask_pixelwise():
    image = np.full((90, 140, 3), 128, dtype=np.uint8)
    image[20:70, 30:110] = 205
    image[:, 90:] = 70
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    for block, offset in ((3, 2), (15, 5), (31, 0)):
        result = run_threshold(image, "adaptive", blockSize=block, offsetC=offset)
        expected = cv2.adaptiveThreshold(
            gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, block, offset)
        mask = decode(result["artifacts"]["mask"]["imageBase64"], cv2.IMREAD_GRAYSCALE)
        assert np.array_equal(mask, expected)
        source = result["artifacts"]["source"]
        assert source["blockSize"] == block and source["offsetC"] == offset
        assert source["mismatchPixels"] == 0
        assert source["thresholdMapBase64"].startswith("iVBOR")
        for probe in result["artifacts"]["mask"]["probes"]:
            assert probe["foreground"] == (probe["gray"] > probe["threshold"])


def test_threshold_rejects_invalid_windows_and_reports_all_background(sample_image):
    with pytest.raises(Exception) as error:
        service.request_params("threshold", {"mode": "adaptive", "blockSize": 30})
    assert "奇数" in str(error.value)
    result = run_threshold(sample_image, "fixed", threshold=255)
    assert result["allBackground"] is True
    assert "全部像素判为背景" in result["message"]
    assert result["classes"][1]["pixelCount"] == 0


def test_watershed_marks_seeds_background_unknown_and_boundaries():
    image = np.full((160, 220, 3), 20, dtype=np.uint8)
    cv2.circle(image, (60, 80), 32, (230, 230, 230), -1)
    cv2.circle(image, (160, 80), 32, (210, 210, 210), -1)
    params = service.request_params("watershed", {"kernelSize": 3, "dilateIterations": 2, "seedRatio": 0.4})
    result = traditional.watershed(image, params, 0.0, 1.0)
    artifacts = result["artifacts"]
    assert set(artifacts) == {
        "gray", "binary", "opened", "distance", "seeds", "background",
        "unknown", "markers", "boundary",
    }
    assert artifacts["seeds"]["count"] >= 2
    assert artifacts["markers"]["count"] >= 2
    assert artifacts["unknown"]["share"] >= 0
    assert artifacts["binary"]["otsuThreshold"] > 0
    boundary = artifacts["boundary"]
    assert boundary["regionCount"] >= 2
    assert boundary["boundaryPixels"] > 0
    assert (boundary["width"], boundary["height"]) == (220, 160)
    overlay = decode(boundary["boundaryOverlayBase64"])
    assert overlay.shape[:2] == (160, 220)
    assert result["message"] is None


def test_watershed_reports_missing_seeds():
    image = np.zeros((100, 120, 3), dtype=np.uint8)
    params = service.request_params("watershed", {})
    result = traditional.watershed(image, params, 0.0, 1.0)
    assert result["artifacts"]["seeds"]["count"] == 0
    assert result["artifacts"]["boundary"]["regionCount"] == 0
    assert result["artifacts"]["boundary"]["boundaryPixels"] == 0
    assert "未生成前景种子" in result["message"]
    assert result["allBackground"] is True


def test_color_kmeans_labels_centers_and_counts_match_pixels():
    image = np.zeros((60, 90, 3), dtype=np.uint8)
    image[:, :30] = (30, 30, 220)
    image[:, 30:60] = (30, 220, 30)
    image[:, 60:] = (220, 30, 30)
    cv2.setRNGSeed(0)
    params = service.request_params("color_kmeans", {"clusters": 3})
    result = traditional.color_kmeans(image, params, 0.0, 1.0)
    regions = result["artifacts"]["regions"]
    centers = regions["centers"]
    assert len(centers) == 3
    assert sum(center["pixelCount"] for center in centers) == image.shape[0] * image.shape[1]
    assert sum(center["share"] for center in centers) == pytest.approx(1.0)
    expected = {(30, 30, 220), (30, 220, 30), (220, 30, 30)}
    for center in centers:
        color = tuple(center["color"])
        assert min(np.abs(np.array(color) - np.array(item)).sum() for item in expected) < 60
    region_image = decode(regions["regionImageBase64"])
    assert region_image.shape == image.shape
    labels = decode(result["artifacts"]["clusters"]["labelsBase64"], cv2.IMREAD_GRAYSCALE)
    assert labels.shape == image.shape[:2]
    assert labels.max() < 3
    assert set(np.unique(labels)) == {0, 1, 2}
    pseudocolor = decode(regions["pseudocolorBase64"])
    assert regions["pseudocolorBase64"] == result["artifacts"]["clusters"]["pseudocolorBase64"]
    colors = np.array([center["displayColor"] for center in centers])
    assert len(np.unique(colors, axis=0)) == 3
    np.testing.assert_array_equal(pseudocolor[:, :, ::-1], colors[labels])
    scatter = result["artifacts"]["samples"]["scatter"]
    assert len(scatter["points"]) > 100 and len(scatter["centers"]) == 3
    assert result["artifacts"]["clusters"]["compactness"] >= 0


def test_color_kmeans_rejects_k_outside_range():
    with pytest.raises(Exception):
        service.request_params("color_kmeans", {"clusters": 1})
    with pytest.raises(Exception):
        service.request_params("color_kmeans", {"clusters": 17})


@pytest.mark.parametrize("method", ["threshold", "watershed"])
def test_gray_preview_is_grayscale(method, sample_image):
    params = service.request_params(method, {})
    result = getattr(traditional, method)(sample_image, params, 0, 0)
    gray = decode(result["artifacts"]["gray"]["imageBase64"], cv2.IMREAD_UNCHANGED)
    np.testing.assert_array_equal(gray, cv2.cvtColor(sample_image, cv2.COLOR_BGR2GRAY))


def test_watershed_background_and_grown_regions():
    image = bimodal_image()
    params = service.request_params("watershed", {})
    data = traditional.watershed(image, params, 0, 0)["artifacts"]
    opened = decode(data["opened"]["imageBase64"], cv2.IMREAD_GRAYSCALE)
    kernel = np.ones((params["kernelSize"],) * 2, np.uint8)
    outside = cv2.dilate(opened, kernel, iterations=params["dilateIterations"]) == 0
    background = decode(data["background"]["imageBase64"])
    np.testing.assert_array_equal((background != image).any(axis=2), outside)
    unknown = (decode(data["unknown"]["imageBase64"]) != image).any(axis=2)
    assert not np.any(outside & unknown)
    initial = decode(data["markers"]["imageBase64"])
    final = decode(data["boundary"]["regionImageBase64"])
    assert np.any(initial[unknown] != final[unknown])
    assert (final == (0, 0, 255)).all(axis=2).sum() == data["boundary"]["boundaryPixels"]
    empty = traditional.watershed(np.zeros_like(image), params, 0, 0)
    assert empty["artifacts"]["markers"]["count"] == 0


def test_adaptive_probe_retains_full_resolution_and_signed_threshold():
    image = bimodal_image()
    image[:, :10] = 0
    source = run_threshold(image, "adaptive", blockSize=5, offsetC=7)["artifacts"]["source"]
    mask, mean, gray = cv2.split(decode(source["pixelDataBase64"]))
    np.testing.assert_array_equal(gray, cv2.cvtColor(image, cv2.COLOR_BGR2GRAY))
    np.testing.assert_array_equal(mean, cv2.blur(gray, (5, 5), borderType=cv2.BORDER_REPLICATE))
    threshold = mean.astype(np.int16) - source["offsetC"]
    assert threshold[0, 0] == -7
    np.testing.assert_array_equal(mask > 0, gray > threshold)
