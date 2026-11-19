import cv2
import numpy as np


KERNELS = {
    "sharpen": np.array([[0, -1, 0], [-1, 5, -1], [0, -1, 0]], dtype=np.float32),
    "mean": np.full((3, 3), 1 / 9, dtype=np.float32),
}


def gaussian(image, kernel_size):
    return cv2.GaussianBlur(image, (kernel_size, kernel_size), 0)


def contrast(image, gain):
    return cv2.convertScaleAbs(image, alpha=gain)


def convolution(image, kernel):
    return cv2.filter2D(image, -1, KERNELS[kernel])


def harris(image, quality_level):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    corners = cv2.goodFeaturesToTrack(
        gray, maxCorners=100, qualityLevel=quality_level, minDistance=8,
        blockSize=3, useHarrisDetector=True, k=0.04,
    )
    result = image.copy()
    if corners is not None:
        for column, row in np.rint(corners.reshape(-1, 2)).astype(int):
            cv2.circle(result, (int(column), int(row)), 3, (0, 0, 255), -1)
    return result


def canny(image, low, high):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    return cv2.Canny(gray, low, high)


DEFAULTS = {
    "gaussian": {"kernelSize": 5},
    "contrast": {"gain": 1.5},
    "convolution": {"kernel": "sharpen"},
    "harris": {"qualityLevel": 0.01},
    "canny": {"low": 50, "high": 150},
}


def number(value, lower, upper):
    return type(value) in (int, float) and lower <= value <= upper


def process_image(image, algorithm, params):
    if algorithm not in DEFAULTS:
        raise ValueError("不支持该算法")
    defaults = DEFAULTS[algorithm]
    if not isinstance(params, dict) or params.keys() - defaults.keys():
        raise ValueError("参数必须是 JSON 对象，且只能包含该算法支持的字段")
    effective = defaults | params

    if algorithm == "gaussian":
        size = effective["kernelSize"]
        if type(size) is not int or size not in (3, 5, 7, 9):
            raise ValueError("kernelSize 必须为 3、5、7 或 9")
        result = gaussian(image, size)
    elif algorithm == "contrast":
        gain = effective["gain"]
        if not number(gain, 1, 3):
            raise ValueError("gain 必须是 1.0 到 3.0 的数值")
        result = contrast(image, gain)
    elif algorithm == "convolution":
        kernel = effective["kernel"]
        if not isinstance(kernel, str) or kernel not in KERNELS:
            raise ValueError("kernel 必须为 sharpen 或 mean")
        result = convolution(image, kernel)
        effective["matrix"] = KERNELS[kernel].tolist()
    elif algorithm == "harris":
        quality = effective["qualityLevel"]
        if not number(quality, 0.01, 0.20):
            raise ValueError("qualityLevel 必须是 0.01 到 0.20 的数值")
        result = harris(image, quality)
    else:
        low, high = effective["low"], effective["high"]
        if type(low) is not int or type(high) is not int or not 0 <= low < high <= 255:
            raise ValueError("Canny 阈值须为整数，且 0 ≤ low < high ≤ 255")
        result = canny(image, low, high)
    return result, effective
