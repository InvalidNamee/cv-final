import logging
import os
from dataclasses import asdict
from math import isfinite
from time import perf_counter

import cv2
from fastapi import HTTPException

from processing import decode_image, parse_upload

from . import explain, registry, traditional
from .labels import chinese_labels


logger = logging.getLogger(__name__)

DEFAULT_PARAMS = {
    "topK": 5,
    "includeFeatureMaps": True,
    "includeGradCam": True,
    "targetClassIndex": None,
}
CLASSIC_CNN = {"alexnet", "vgg16", "googlenet"}


SUPPORTED_PARAMS = {
    "topK": {"type": "integer", "min": 1, "max": 10},
    "includeFeatureMaps": {"type": "boolean"},
    "includeGradCam": {"type": "boolean"},
    "targetClassIndex": {"type": "integer", "min": 0, "max": registry.CLASS_COUNT - 1},
}

_DEVICE_ERRORS = {
    "cuda": (
        "no kernel image is available",
        "not compiled with cuda enabled",
        "cuda driver version is insufficient",
        "found no nvidia driver",
        "cuda error: invalid device ordinal",
        "cuda error: operation not supported",
        "cuda out of memory",
        "not implemented for 'cuda'",
        "from the 'cuda' backend",
        "cudnn_status_not_supported",
    ),
    "mps": (
        "not currently implemented for the mps device",
        "not implemented for 'mps'",
        "from the 'mps' backend",
        "not linked with support for mps devices",
        "mps backend is not available",
        "mps backend out of memory",
        "mps not implemented",
    ),
}


def mps_fallback_enabled():
    return os.getenv("PYTORCH_ENABLE_MPS_FALLBACK", "0") not in {"", "0"}


def device_candidates(torch):
    if torch.cuda.is_available():
        yield "cuda"
    if torch.backends.mps.is_available() and not mps_fallback_enabled():
        yield "mps"
    yield "cpu"


def device_failure(torch, device, error):
    return device != "cpu" and (
        isinstance(error, torch.OutOfMemoryError)
        or any(fragment in str(error).lower() for fragment in _DEVICE_ERRORS[device])
    )


def model_status():
    devices = []
    try:
        torch, _, _ = registry.classification_runtime()
        devices = list(device_candidates(torch))
    except HTTPException:
        pass

    entries = traditional.traditional_model_status()
    for algorithm, definition in registry.MODELS.items():
        path = registry.model_path(algorithm, definition)
        entries.append({
            "id": algorithm,
            "paradigm": "deep",
            "group": "classic-cnn" if algorithm in CLASSIC_CNN else "modern",
            "labelSpace": "imagenet-1k",
            "availableDevices": devices,
            "name": definition.name,
            "family": definition.family,
            "description": definition.description,
            "weights": registry.WEIGHTS,
            "inputSize": registry.INPUT_SIZE,
            "parameterCount": definition.parameter_count,
            "weightFilename": definition.filename,
            "weightSha256": definition.sha256,
            "weightReady": registry.weight_ready(path, definition),
            "weightPath": str(path),
            "stages": [asdict(stage) for stage in definition.stages],
            "defaultParams": DEFAULT_PARAMS,
            "supportedParams": SUPPORTED_PARAMS,
        })
    return {
        "runtimeAvailable": bool(devices),
        "availableDevices": devices,
        "preferredDevice": devices[0] if devices else None,
        "mpsFallbackEnabled": mps_fallback_enabled(),
        "modelDir": str(registry.model_dir()),
        "models": entries,
    }


def request_params(algorithm, params):
    if algorithm not in registry.MODELS and algorithm not in traditional.METHODS:
        raise HTTPException(400, "不支持该分类模型")
    if not isinstance(params, dict) or params.keys() - DEFAULT_PARAMS.keys():
        raise HTTPException(400, "分类参数必须为 JSON 对象，仅支持 topK、includeFeatureMaps、includeGradCam 和 targetClassIndex")

    for key, value in params.items():
        rule = SUPPORTED_PARAMS[key]
        if rule["type"] == "boolean":
            if type(value) is not bool:
                raise HTTPException(400, f"{key} 必须为布尔值")
        elif type(value) is not int or not rule["min"] <= value <= rule["max"]:
            raise HTTPException(400, f"{key} 必须为 {rule['min']} 到 {rule['max']} 的整数")
    if algorithm in traditional.METHODS:
        if params.get("includeFeatureMaps") or params.get("includeGradCam") or "targetClassIndex" in params:
            raise HTTPException(400, "传统分类仅支持 topK，不生成深度网络特征图或 Grad-CAM")
        return {"topK": params.get("topK", DEFAULT_PARAMS["topK"])}
    return DEFAULT_PARAMS | params


def elapsed_ms(started):
    return (perf_counter() - started) * 1000


def run_inference(torch, model, definition, device, tensor, crop_bgr, params):
    collect_features = params["includeFeatureMaps"]
    collect_cam = params["includeGradCam"]
    if collect_features:
        layers = (
            [stage.layerName for stage in definition.stages]
            + [node.layerName for node in definition.detail_nodes]
            + [definition.global_layer]
        )
    else:
        layers = []
    if collect_cam:
        layers.append(definition.grad_cam_layer)

    started = perf_counter()
    residuals = registry.VIT_RESIDUAL_INPUTS if collect_features and definition.token_grid else ()
    with explain.capture_outputs(model, layers, residuals) as outputs:
        with torch.enable_grad() if collect_cam else torch.inference_mode():
            model_input = tensor.to(device)
            if collect_cam:
                model_input = model_input.detach().requires_grad_(True)
            logits = model(model_input)
            if logits.device.type != device or tuple(logits.shape) != (1, registry.CLASS_COUNT):
                raise RuntimeError("模型输出的设备或类别维度不符合定义")
            raw = logits[0].detach()
            scores, indices = raw.softmax(dim=0).topk(params["topK"])
            rows = torch.stack((indices, raw[indices], scores), dim=1).tolist()
            inference_ms = elapsed_ms(started)
            explain_started = perf_counter()
            if collect_cam:
                target = params["targetClassIndex"]
                if target is None:
                    target = int(rows[0][0])
                cam = explain.grad_cam(torch, definition, outputs[definition.grad_cam_layer], logits, target, crop_bgr)
            else:
                cam = None
        maps = explain.feature_maps(torch, definition, outputs) if collect_features else None
        if residuals:
            maps["residualInputs"] = {
                stage.id: explain.stage_summary(torch, definition, stage, outputs[stage.id])
                | {"sequenceShape": list(outputs[stage.id].shape)}
                for stage in residuals
            }
    return rows, maps, cam, inference_ms, elapsed_ms(explain_started)


def predict(torch, models, algorithm, definition, tensor, crop_bgr, params):
    path = registry.model_path(algorithm, definition)
    failed_ms = 0.0
    failures = []
    for device in device_candidates(torch):
        started = perf_counter()
        try:
            model, lock = registry.model_on_device(torch, models, algorithm, definition, path, device)
            with lock:
                load_ms = elapsed_ms(started)
                rows, maps, cam, inference_ms, explain_ms = run_inference(
                    torch, model, definition, device, tensor, crop_bgr, params,
                )
            fallback = "，".join(failures) + f"，已回退至 {device.upper()}" if failures else None
            return device, rows, maps, cam, inference_ms + load_ms + failed_ms, explain_ms, fallback
        except RuntimeError as error:
            if not device_failure(torch, device, error):
                raise
            failed_ms += elapsed_ms(started)
            reason = "显存不足" if isinstance(error, torch.OutOfMemoryError) or "out of memory" in str(error).lower() else "设备不兼容"
            failures.append(f"{device.upper()} {reason}")
            logger.warning("分类模型 %s 无法在 %s 完成推理，将重试下一设备：%s", algorithm, device, error)
    raise RuntimeError("没有可完成分类的设备")


def classify_upload(content_type, body):
    started = perf_counter()
    data, algorithm, requested = parse_upload(content_type, body)
    params = request_params(algorithm, requested)
    image = decode_image(data)
    decode_ms = elapsed_ms(started)
    if algorithm in traditional.METHODS:
        try:
            return traditional.classify(algorithm, image, params, started, decode_ms)
        except (RuntimeError, cv2.error, ValueError) as error:
            logger.exception("传统图像分类失败：%s", algorithm)
            raise HTTPException(500, "传统图像分类失败，请重试") from error

    definition = registry.MODELS[algorithm]
    torch, models, functional = registry.classification_runtime()
    weights = models.get_model_weights(algorithm)[registry.WEIGHTS]

    try:
        preprocess_started = perf_counter()
        labels = weights.meta["categories"]
        labels_zh = chinese_labels()
        tensor, crop_bgr, preprocessing = explain.preprocess_image(image, torch, functional, weights.transforms())
        preprocess_ms = elapsed_ms(preprocess_started)
        device, rows, maps, cam, inference_ms, explain_ms, fallback = predict(
            torch, models, algorithm, definition, tensor, crop_bgr, params,
        )
        predictions = []
        for index, logit, score in rows:
            if not (isfinite(logit) and isfinite(score)):
                raise RuntimeError("模型返回非有限分数")
            index = int(index)
            predictions.append({
                "classIndex": index, "label": labels[index], "labelZh": labels_zh[index],
                "logit": logit, "score": score,
            })
        if cam is not None:
            target = cam["targetClassIndex"]
            cam.update(targetLabel=labels[target], targetLabelZh=labels_zh[target])
    except (RuntimeError, cv2.error, OSError, ValueError) as error:
        logger.exception("图像分类失败：%s", algorithm)
        raise HTTPException(500, "图像分类失败，请重试") from error

    height, width = image.shape[:2]
    return {
        "algorithm": algorithm,
        "name": definition.name,
        "family": definition.family,
        "paradigm": "deep",
        "group": "classic-cnn" if algorithm in CLASSIC_CNN else "modern",
        "labelSpace": "imagenet-1k",
        "traditionalArtifacts": None,
        "weights": registry.WEIGHTS,
        "backend": device,
        "deviceFallback": fallback,
        "params": params,
        "input": {"width": width, "height": height},
        "preprocessing": preprocessing,
        "predictions": predictions,
        "featureMaps": maps,
        "gradCam": cam,
        "timingMs": {
            "decodeMs": decode_ms,
            "preprocessMs": preprocess_ms,
            "inferenceMs": inference_ms,
            "explainMs": explain_ms,
            "totalMs": elapsed_ms(started),
        },
    }
