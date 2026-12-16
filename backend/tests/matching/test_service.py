import cv2
import numpy as np
import pytest
from fastapi import HTTPException

from matching.router import SAMPLE_DIR, sample_manifest
from matching.service import matching_params, process_pair, process_sift, projection_canvas, sift_params


@pytest.mark.parametrize("detector", ["sift", "orb"])
@pytest.mark.parametrize("blend_mode", ["average", "feather"])
def test_registers_and_stitches_both_sample_pairs(detector, blend_mode):
    for pair in sample_manifest():
        a, b = (cv2.imread(str(SAMPLE_DIR / pair[key])) for key in ("imageA", "imageB"))
        assert a is not None and b is not None
        params = matching_params({"detector": detector, "blendMode": blend_mode}, True)
        result = process_pair(a, b, params, True)
        assert result["backend"] == "cpu"
        assert np.asarray(result["homography"]).shape == (3, 3)
        assert result["rawMatchCount"] >= result["goodMatchCount"] >= result["inlierCount"] >= 4
        assert result["inlierRatio"] > 0.4
        assert a.shape[1] < result["stitchedSize"]["width"] <= 4096


def test_unrelated_noise_is_not_stitched():
    rng = np.random.default_rng(42)
    images = [rng.integers(0, 256, (340, 360, 3), dtype=np.uint8) for _ in range(2)]
    with pytest.raises(HTTPException) as error:
        process_pair(*images, matching_params({}, False))
    assert error.value.status_code == 422


@pytest.mark.parametrize("homography", [
    [[1, 0, -5000], [0, 1, 0], [0, 0, 1]],
    [[1, 0, 0], [0, 1, 0], [-0.06, 0, 1]],
])
def test_canvas_rejects_extreme_and_horizon_crossing_projections(homography):
    image = np.zeros((20, 20, 3), dtype=np.uint8)
    with pytest.raises(HTTPException) as error:
        projection_canvas(image, image, np.float64(homography))
    assert error.value.status_code == 422
    assert "4096" in error.value.detail


def test_single_image_sift_service_and_parameter_sensitivity():
    image = cv2.imread(str(SAMPLE_DIR / "texture-a.jpg"))
    assert image is not None
    default_res = process_sift(image, sift_params({}))
    strict_res = process_sift(image, sift_params({"nfeatures": 50, "contrastThreshold": 0.1}))
    assert default_res["backend"] == "cpu"
    assert default_res["keypointCount"] >= strict_res["keypointCount"] > 0
    assert default_res["descriptorShape"] == [default_res["keypointCount"], 128]
    assert len(default_res["keypoints"]) <= 20
    assert default_res["descriptorsPreview"]["l2NormMean"] > 0

    blank = np.zeros((128, 128, 3), dtype=np.uint8)
    empty_res = process_sift(blank, sift_params({}))
    assert empty_res["keypointCount"] == 0
    assert empty_res["descriptorShape"] == [0, 128]


def test_shared_canvas_uses_both_images_and_compensates_negative_origin():
    a = np.zeros((80, 120, 3), np.uint8)
    b = np.zeros((40, 50, 3), np.uint8)
    transform = np.float64([[1, 0, -10], [0, 1, -5], [0, 0, 1]])
    translation, size = projection_canvas(a, b, transform)
    assert size == (130, 85)
    np.testing.assert_allclose(translation @ transform, np.eye(3))
