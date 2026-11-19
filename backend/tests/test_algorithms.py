import cv2
import numpy as np
import pytest

from algorithms import process_image


@pytest.fixture
def image():
    source = np.full((64, 64, 3), 50, dtype=np.uint8)
    source[16:48, 16:48] = 80
    return source


@pytest.mark.parametrize("algorithm", ["gaussian", "contrast", "convolution", "harris", "canny"])
def test_output_can_be_encoded_as_png(image, algorithm):
    result, _ = process_image(image, algorithm, {})
    success, encoded = cv2.imencode(".png", result)
    assert success
    assert np.array_equal(cv2.imdecode(encoded, cv2.IMREAD_UNCHANGED), result)


def test_gaussian_kernel_size_changes_result(image):
    narrow, _ = process_image(image, "gaussian", {"kernelSize": 3})
    wide, params = process_image(image, "gaussian", {"kernelSize": 9})
    assert not np.array_equal(narrow, wide)
    assert params == {"kernelSize": 9}


def test_contrast_gain_changes_intensity(image):
    result, params = process_image(image, "contrast", {"gain": 2})
    assert result[0, 0, 0] == 100
    assert result[32, 32, 0] == 160
    assert params == {"gain": 2}


def test_convolution_reports_the_matrix_it_used(image):
    result, params = process_image(image, "convolution", {"kernel": "mean"})
    assert params["kernel"] == "mean"
    np.testing.assert_allclose(params["matrix"], np.full((3, 3), 1 / 9))
    assert result[16, 16, 0] == 63


def test_harris_marks_corners_but_does_not_modify_input(image):
    result, _ = process_image(image, "harris", {})
    assert result[16, 16].tolist() == [0, 0, 255]
    assert image[16, 16].tolist() == [80, 80, 80]
    blank = np.zeros_like(image)
    assert np.array_equal(process_image(blank, "harris", {})[0], blank)


def test_canny_thresholds_change_weak_edges(image):
    edges, _ = process_image(image, "canny", {"low": 20, "high": 60})
    no_edges, _ = process_image(image, "canny", {"low": 150, "high": 200})
    assert np.count_nonzero(edges) > 0
    assert np.count_nonzero(no_edges) == 0
