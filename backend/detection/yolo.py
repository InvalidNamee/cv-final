"""YOLOv8n 单阶段检测与三尺度中间产物采集。"""

from threading import Lock
from time import perf_counter

import cv2
import numpy as np
from fastapi import HTTPException

from . import explain, labels, registry

IMGSZ = 640
DEFAULT_PARAMS = {
    "yolov8n": {
        "scoreThreshold": 0.25,
        "nmsThreshold": 0.5,
        "maxDetections": 20,
    },
}
# YOLOv8n 的网络层号与模块类型；读取权重后核对，避免结构不符时给出误导性讲解。
LAYER_LAYOUT = {
    0: ("Conv", "Stem Conv (3×3, s=2)"),
    2: ("C2f", "C2f 阶段 1 (stride 4)"),
    4: ("C2f", "C2f 阶段 2 (stride 8 · P3)"),
    6: ("C2f", "C2f 阶段 3 (stride 16 · P4)"),
    8: ("C2f", "C2f 阶段 4 (stride 32)"),
    9: ("SPPF", "SPPF 空间金字塔池化 (P5)"),
    12: ("C2f", "自顶向下融合 C2f (P4)"),
    15: ("C2f", "自顶向下融合 C2f (P3)"),
    18: ("C2f", "自底向上融合 C2f (P4)"),
    21: ("C2f", "自底向上融合 C2f (P5)"),
}
SCALE_GRIDS = {"P3": 8, "P4": 16, "P5": 32}

_models = {}
_model_lock = registry.load_lock()


def method_parameters():
    return DEFAULT_PARAMS["yolov8n"]


def load_model(YOLO, definition, path, device):
    key = definition.id, path, device
    with _model_lock:
        try:
            revision = registry.weight_revision(path)
        except OSError as error:
            _models.pop(key, None)
            raise HTTPException(503, registry.WEIGHT_ERROR) from error
        cached = _models.get(key)
        if cached is not None and cached[0] == revision:
            return cached[1], cached[2]
        _models.pop(key, None)
        try:
            with path.open("rb") as source:
                registry.verify_weight(source, definition.weight_sha256)
            wrapper = YOLO(str(path))
            net = wrapper.model
        except (OSError, RuntimeError, ValueError, TypeError, KeyError) as error:
            raise HTTPException(503, registry.WEIGHT_ERROR) from error
        cached = revision, net.float().eval().requires_grad_(False).to(device), Lock()
        _models[key] = cached
        return cached[1], cached[2]


def _letterbox(image):
    import torch
    from ultralytics.data.augment import LetterBox

    height, width = image.shape[:2]
    letterbox = LetterBox((IMGSZ, IMGSZ), auto=False, scaleup=True)
    padded = letterbox(image=image)
    scale = min(IMGSZ / height, IMGSZ / width)
    new_width, new_height = round(width * scale), round(height * scale)
    pad_x, pad_y = (IMGSZ - new_width) / 2, (IMGSZ - new_height) / 2
    tensor = np.ascontiguousarray(padded[:, :, ::-1].transpose(2, 0, 1))
    return padded, torch.from_numpy(tensor).float().unsqueeze(0) / 255, scale, pad_x, pad_y


def detect(image, params, definition, net, device, started, decode_ms):
    import torch
    from ultralytics.utils.nms import non_max_suppression, xywh2xyxy
    from ultralytics.utils.ops import scale_boxes

    height, width = image.shape[:2]
    preprocess_started = perf_counter()
    padded, tensor, scale, pad_x, pad_y = _letterbox(image)
    preprocess_ms = (perf_counter() - preprocess_started) * 1000

    layer_types = {index: net.model[index].__class__.__name__ for index in LAYER_LAYOUT}
    if layer_types != {index: expected for index, (expected, _label) in LAYER_LAYOUT.items()}:
        raise RuntimeError("YOLOv8n 网络结构与预期层号不一致")

    captures = {}
    handles = []

    def hook(index):
        return lambda _module, _inputs, output: captures.setdefault(index, output.detach().clone())

    for index in LAYER_LAYOUT:
        handles.append(net.model[index].register_forward_hook(hook(index)))

    detect_head = net.model[-1]
    cls_captures, box_captures = {}, {}
    for index in range(3):
        handles.append(detect_head.cv3[index].register_forward_hook(
            lambda _module, _inputs, output, index=index: cls_captures.__setitem__(index, output.detach().float().cpu())))
        handles.append(detect_head.cv2[index].register_forward_hook(
            lambda _module, _inputs, output, index=index: box_captures.__setitem__(index, output.detach().float().cpu())))

    try:
        registry.synchronize(torch, device)
        inference_started = perf_counter()
        with torch.inference_mode():
            output = net(tensor.to(device))
        predictions = output[0] if isinstance(output, (tuple, list)) else output
        if predictions.device.type != device:
            raise RuntimeError("检测输出设备与请求设备不一致")
        registry.synchronize(torch, device)
        inference_ms = (perf_counter() - inference_started) * 1000
    finally:
        for handle in handles:
            handle.remove()

    postprocess_started = perf_counter()
    predictions = predictions.float().cpu()
    conf = float(params["scoreThreshold"])
    # Ultralytics 原地转换坐标，保留原始 xywh 供抑制前预览。
    detections_raw = non_max_suppression(
        predictions.clone(), conf, float(params["nmsThreshold"]), max_det=int(params["maxDetections"]))
    raw = detections_raw[0].detach().cpu().numpy() if detections_raw else np.zeros((0, 6))

    names = net.names
    detections = []
    if raw.size:
        boxes = scale_boxes((IMGSZ, IMGSZ), torch.from_numpy(raw[:, :4].copy()), (height, width)).numpy()
        for box, score, class_id in zip(boxes, raw[:, 4], raw[:, 5], strict=True):
            name = names.get(int(class_id), "object")
            class_index = labels.label_index(name)
            class_index, label, label_zh = labels.coco_label(class_index)
            x1, y1, x2, y2 = (float(value) for value in box)
            x1, y1 = max(0.0, x1), max(0.0, y1)
            x2, y2 = min(float(width), x2), min(float(height), y2)
            if x2 <= x1 or y2 <= y1:
                continue
            detections.append({
                "box": [x1, y1, x2, y2], "classIndex": class_index, "label": label,
                "labelZh": label_zh, "score": round(float(score), 4),
            })
    detections.sort(key=lambda entry: entry["score"], reverse=True)

    flat = predictions[0]
    pre_conf = flat[4:].amax(dim=0)
    mask = pre_conf >= conf
    candidate_boxes = flat[:4, mask].transpose(0, 1)
    candidate_scores = pre_conf[mask]
    order = candidate_scores.argsort(descending=True)[:120]
    candidate_xyxy = xywh2xyxy(candidate_boxes[order])
    if len(candidate_xyxy):
        candidate_xyxy = scale_boxes((IMGSZ, IMGSZ), candidate_xyxy, (height, width))
    candidate_image = explain.draw_candidates(
        image, [[box[0], box[1], box[2] - box[0], box[3] - box[1]] for box in candidate_xyxy.tolist()],
        limit=120) if candidate_xyxy.numel() else None

    stages = {}
    for index, (_type_name, label) in LAYER_LAYOUT.items():
        stages[index] = explain.feature_summary(
            torch, f"yolo-layer-{index}", label, f"model.{index}", captures[index])
    backbone = {"stages": [stages[index] for index in (0, 2, 4, 6, 8, 9)]}
    top_down = {"stages": [stages[index] for index in (12, 15)]}
    bottom_up = {"stages": [stages[index] for index in (18, 21)]}

    scale_infos = []
    for index, (name, stride) in enumerate(SCALE_GRIDS.items()):
        logits = cls_captures[index]
        box_logits = box_captures[index]
        probabilities = logits.sigmoid()
        confidence = probabilities.amax(dim=1)
        grid_height, grid_width = confidence.shape[1], confidence.shape[2]
        distances = box_logits.view(1, 4, 16, grid_height, grid_width).softmax(dim=2)  # DFL 距离分布
        expected = (distances * torch.arange(16, device=distances.device).view(1, 1, 16, 1, 1)).sum(dim=2)
        scale_infos.append({
            "id": name,
            "stride": stride,
            "grid": [grid_width, grid_height],
            "anchors": grid_width * grid_height,
            "meanScore": float(confidence.mean()),
            "maxScore": float(confidence.max()),
            "aboveThreshold": int((confidence >= conf).sum()),
            "boxDistances": [round(float(value), 3) for value in expected.mean(dim=(0, 2, 3))],
        })

    heads = {
        "scales": scale_infos,
        "classes": len(names),
        "anchorFree": True,
        "area": {"small": SCALE_GRIDS["P3"], "medium": SCALE_GRIDS["P4"], "large": SCALE_GRIDS["P5"]},
    }

    final_overlay = explain.draw_detections(image, detections)
    nms = {
        "before": int(pre_conf.ge(conf).sum()),
        "after": len(detections),
        "iouThreshold": float(params["nmsThreshold"]),
        "scoreThreshold": conf,
        "beforeImageBase64": candidate_image["imageBase64"] if candidate_image else None,
        "afterImageBase64": final_overlay["imageBase64"],
        "decodedScale": "xywh → xyxy，去补边后映射回原图",
    }

    result = {
        "algorithm": definition.id,
        "name": definition.name,
        "family": definition.family,
        "group": definition.group,
        "paradigm": definition.paradigm,
        "labelSpace": definition.label_space,
        "backend": device,
        "deviceFallback": None,
        "params": params,
        "input": {"width": width, "height": height},
        "detections": detections,
        "detectionCount": len(detections),
        "candidates": None,
        "empty": not detections,
        "message": None if detections else "本次没有框通过分数阈值：可降低分数阈值，或换用目标更清晰的图像。",
        "artifacts": {
            "preprocess": {
                "scale": scale,
                "pad": [pad_x, pad_y],
                "inputShape": [IMGSZ, IMGSZ],
                "imageBase64": explain.png_base64(explain.resize_to_max(padded, 640)[0]),
            },
            "backbone": backbone,
            "topDown": top_down,
            "bottomUp": bottom_up,
            "heads": heads,
            "nms": nms,
            "overlay": final_overlay,
        },
        "timingMs": {
            "decodeMs": decode_ms,
            "preprocessMs": preprocess_ms,
            "inferenceMs": inference_ms,
            "postprocessMs": (perf_counter() - postprocess_started) * 1000,
            "totalMs": (perf_counter() - started) * 1000,
        },
    }
    return result
