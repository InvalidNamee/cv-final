"""图像分割请求参数校验、方法分发与设备回退。"""

import logging
from time import perf_counter

import cv2
from fastapi import HTTPException

from processing import decode_image, parse_upload

from . import deeplab, lraspp, registry, traditional

logger = logging.getLogger(__name__)

DEFAULT_PARAMS = {
    "threshold": {"mode": "fixed", "threshold": 127, "blockSize": 31, "offsetC": 5},
    "watershed": {"kernelSize": 3, "dilateIterations": 2, "seedRatio": 0.4},
    "color_kmeans": {"clusters": 5},
    "deeplabv3_resnet50": {},
    "lraspp_mobilenet_v3_large": {},
}

SUPPORTED_PARAMS = {
    "threshold": {
        "mode": {"type": "select", "options": ["fixed", "otsu", "adaptive"]},
        "threshold": {"type": "integer", "min": 0, "max": 255},
        "blockSize": {"type": "integer", "min": 3, "max": 99},
        "offsetC": {"type": "integer", "min": 0, "max": 20},
    },
    "watershed": {
        "kernelSize": {"type": "integer", "min": 3, "max": 15},
        "dilateIterations": {"type": "integer", "min": 1, "max": 5},
        "seedRatio": {"type": "number", "min": 0.05, "max": 0.9},
    },
    "color_kmeans": {
        "clusters": {"type": "integer", "min": 2, "max": 16},
    },
    "deeplabv3_resnet50": {},
    "lraspp_mobilenet_v3_large": {},
}


def method_catalog():
    status = registry.model_status()
    for entry in status["methods"]:
        entry["defaultParams"] = DEFAULT_PARAMS[entry["id"]]
        entry["supportedParams"] = SUPPORTED_PARAMS[entry["id"]]
    return status


def _validate(key, rule, value):
    if rule["type"] == "select":
        if value not in rule["options"]:
            raise HTTPException(400, f"{key} 必须为 {'、'.join(rule['options'])} 之一")
        return
    if rule["type"] == "integer":
        if type(value) is not int or not rule["min"] <= value <= rule["max"]:
            raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 的整数")
        if key in {"blockSize", "kernelSize"} and value % 2 == 0:
            raise HTTPException(400, f"{key} 必须为奇数")
        return
    if type(value) not in (int, float) or not rule["min"] <= value <= rule["max"]:
        raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 的数字")


def request_params(algorithm, params):
    if algorithm not in registry.METHODS:
        raise HTTPException(400, "不支持该图像分割方法")
    defaults = DEFAULT_PARAMS[algorithm]
    if not isinstance(params, dict) or params.keys() - defaults.keys():
        names = "、".join(defaults) or "无"
        raise HTTPException(400, f"图像分割参数必须为 JSON 对象，仅支持 {names}")
    for key, value in params.items():
        _validate(key, SUPPORTED_PARAMS[algorithm][key], value)
    return defaults | params


def detect_deep(algorithm, image, definition, started, decode_ms):
    torch, segmentation, weights_enums = registry.deep_runtime()
    path = registry.model_path(definition)
    weights = weights_enums[algorithm].COCO_WITH_VOC_LABELS_V1
    height, width = image.shape[:2]
    short_edge = weights.transforms().resize_size[0]
    if max(height, width) * short_edge // min(height, width) > 8192:
        raise HTTPException(413, "图像长宽比过大，缩放后长边不能超过 8192 像素")
    failures = []
    for device in registry.device_candidates(torch):
        try:
            if algorithm == "deeplabv3_resnet50":
                model, lock = deeplab.load_model(segmentation, definition, path, device)
                with lock:
                    result = deeplab.detect(image, definition, weights, model, device, started, decode_ms)
            else:
                model, lock = lraspp.load_model(segmentation, definition, path, device)
                with lock:
                    result = lraspp.detect(image, definition, weights, model, device, started, decode_ms)
            if failures:
                result["deviceFallback"] = "；".join(failures)
            return result
        except RuntimeError as error:
            if not registry.device_failure(torch, device, error):
                raise
            failures.append(f"{device} 无法完成推理（{error}），已回退")
            logger.warning("%s 在 %s 上执行失败，尝试下一设备：%s", algorithm, device, error)
    raise RuntimeError("没有可完成图像分割的设备")


def detect_upload(content_type, body):
    started = perf_counter()
    data, algorithm, requested = parse_upload(content_type, body)
    params = request_params(algorithm, requested)
    image = decode_image(data)
    decode_ms = (perf_counter() - started) * 1000
    definition = registry.METHODS[algorithm]
    try:
        if algorithm == "threshold":
            return traditional.threshold(image, params, started, decode_ms)
        if algorithm == "watershed":
            return traditional.watershed(image, params, started, decode_ms)
        if algorithm == "color_kmeans":
            pixels = int(image.shape[0] * image.shape[1])
            if params["clusters"] > pixels:
                raise HTTPException(400, "聚类数不能超过像素总数，请调小 clusters")
            return traditional.color_kmeans(image, params, started, decode_ms)
        if algorithm in registry.DEEP_METHODS:
            return detect_deep(algorithm, image, definition, started, decode_ms)
    except HTTPException:
        raise
    except (RuntimeError, cv2.error, ValueError) as error:
        logger.exception("图像分割失败：%s", algorithm)
        raise HTTPException(500, "图像分割失败，请重试") from error
    raise HTTPException(400, "不支持该图像分割方法")
