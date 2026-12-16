"""目标检测请求参数校验、方法分发与设备回退。"""

import logging
from time import perf_counter

import cv2
from fastapi import HTTPException

from processing import decode_image, parse_upload

from . import faster_rcnn, registry, traditional, yolo

logger = logging.getLogger(__name__)

DEFAULT_PARAMS = {
    "sliding_window_hog": {
        "scale": 1.05,
        "winStride": 16,
        "scoreThreshold": 0.5,
        "nmsThreshold": 0.3,
    },
    "selective_search": {
        "strategy": "fast",
        "maxCandidates": 100,
    },
    "fasterrcnn_resnet50_fpn_v2": {
        "scoreThreshold": 0.5,
        "nmsThreshold": 0.5,
        "maxDetections": 20,
    },
    "yolov8n": {
        "scoreThreshold": 0.25,
        "nmsThreshold": 0.5,
        "maxDetections": 20,
    },
}

SUPPORTED_PARAMS = {
    "sliding_window_hog": {
        "scale": {"type": "number", "min": 1.05, "max": 2.0, "step": 0.05},
        "winStride": {"type": "integer", "min": 8, "max": 64, "step": 8},
        "scoreThreshold": {"type": "number", "min": -0.5, "max": 1.5, "step": 0.05},
        "nmsThreshold": {"type": "number", "min": 0.1, "max": 0.9, "step": 0.05},
    },
    "selective_search": {
        "strategy": {"type": "select", "options": ["fast", "quality"]},
        "maxCandidates": {"type": "integer", "min": 10, "max": 500, "step": 10},
    },
    "fasterrcnn_resnet50_fpn_v2": {
        "scoreThreshold": {"type": "number", "min": 0.05, "max": 0.95, "step": 0.05},
        "nmsThreshold": {"type": "number", "min": 0.1, "max": 0.95, "step": 0.05},
        "maxDetections": {"type": "integer", "min": 1, "max": 100, "step": 1},
    },
    "yolov8n": {
        "scoreThreshold": {"type": "number", "min": 0.05, "max": 0.95, "step": 0.05},
        "nmsThreshold": {"type": "number", "min": 0.1, "max": 0.95, "step": 0.05},
        "maxDetections": {"type": "integer", "min": 1, "max": 100, "step": 1},
    },
}


def method_catalog():
    status = registry.model_status()
    for entry in status["methods"]:
        entry["defaultParams"] = DEFAULT_PARAMS[entry["id"]]
        entry["supportedParams"] = SUPPORTED_PARAMS[entry["id"]]
    return status


def _validate(algorithm, key, rule, value):
    if rule["type"] == "select":
        if value not in rule["options"]:
            raise HTTPException(400, f"{key} 必须为 {'、'.join(rule['options'])} 之一")
        return
    if rule["type"] == "integer":
        if type(value) is not int or not rule["min"] <= value <= rule["max"]:
            raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 的整数")
        if key == "winStride" and value % 8:
            raise HTTPException(400, "winStride 必须为 8 的倍数，以对齐 HOG 块步幅")
        return
    if type(value) not in (int, float) or not rule["min"] <= value <= rule["max"]:
        raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 的数字")


def request_params(algorithm, params):
    if algorithm not in registry.METHODS:
        raise HTTPException(400, "不支持该目标检测方法")
    defaults = DEFAULT_PARAMS[algorithm]
    if not isinstance(params, dict) or params.keys() - defaults.keys():
        names = "、".join(defaults)
        raise HTTPException(400, f"目标检测参数必须为 JSON 对象，仅支持 {names}")
    for key, value in params.items():
        _validate(algorithm, key, SUPPORTED_PARAMS[algorithm][key], value)
    return defaults | params


def elapsed_ms(started):
    return (perf_counter() - started) * 1000


def detect_deep(algorithm, image, params, definition, started, decode_ms):
    torch, detection, weights_cls = registry.deep_runtime()
    path = registry.model_path(definition)
    failures = []
    for device in registry.device_candidates(torch):
        try:
            if algorithm == "yolov8n":
                model, lock = yolo.load_model(registry.yolo_runtime(), definition, path, device)
                with lock:
                    result = yolo.detect(image, params, definition, model, device, started, decode_ms)
                return _with_fallback(result, failures)
            model, lock = faster_rcnn.load_model(detection, definition, path, device)
            with lock:
                result = faster_rcnn.detect(
                    image, params, definition, weights_cls.COCO_V1, model, device, started, decode_ms)
            return _with_fallback(result, failures)
        except RuntimeError as error:
            if not registry.device_failure(torch, device, error):
                raise
            failures.append(f"{device} 无法完成推理（{error}），已回退")
            logger.warning("%s 在 %s 上执行失败，尝试下一设备：%s", algorithm, device, error)
    raise RuntimeError("没有可完成目标检测的设备")


def _with_fallback(result, failures):
    if failures:
        result["deviceFallback"] = "；".join(failures)
    return result


def detect_upload(content_type, body):
    started = perf_counter()
    data, algorithm, requested = parse_upload(content_type, body)
    params = request_params(algorithm, requested)
    image = decode_image(data)
    decode_ms = elapsed_ms(started)
    definition = registry.METHODS[algorithm]
    try:
        if algorithm == "sliding_window_hog":
            return traditional.sliding_window_hog(image, params, started, decode_ms)
        if algorithm == "selective_search":
            if not registry.selective_search_available():
                raise HTTPException(503, "OpenCV contrib（ximgproc）不可用，请按 README 安装 detection 依赖")
            return traditional.selective_search(image, params, started, decode_ms)
        if algorithm in registry.DEEP_METHODS:
            return detect_deep(algorithm, image, params, definition, started, decode_ms)
    except HTTPException:
        raise
    except (RuntimeError, cv2.error, ValueError) as error:
        logger.exception("目标检测失败：%s", algorithm)
        raise HTTPException(500, "目标检测失败，请重试") from error
    raise HTTPException(400, "不支持该目标检测方法")
