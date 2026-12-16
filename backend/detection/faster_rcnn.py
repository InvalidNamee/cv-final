"""Faster R-CNN（ResNet-50 FPN V2）两阶段检测与中间产物采集。"""

from threading import Lock
from time import perf_counter

import cv2
import numpy as np
from fastapi import HTTPException

from . import explain, registry
from .labels import COCO_ZH_BY_LABEL

MAX_PROPOSAL_PREVIEW = 24
DEFAULT_PARAMS = {
    "fasterrcnn_resnet50_fpn_v2": {
        "scoreThreshold": 0.5,
        "nmsThreshold": 0.5,
        "maxDetections": 20,
    },
}

_models = {}
_model_lock = registry.load_lock()


def method_parameters():
    return DEFAULT_PARAMS["fasterrcnn_resnet50_fpn_v2"]


def load_model(detection, definition, path, device):
    import torch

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
                source.seek(0)
                state = torch.load(source, map_location="cpu", weights_only=True)
            model = detection.fasterrcnn_resnet50_fpn_v2(weights=None, weights_backbone=None)
            model.load_state_dict(state)
        except (OSError, EOFError, RuntimeError, ValueError, TypeError) as error:
            raise HTTPException(503, registry.WEIGHT_ERROR) from error
        cached = revision, model.eval().requires_grad_(False).to(device), Lock()
        _models[key] = cached
        return cached[1], cached[2]


def _capture_hooks(model):
    captures = {}

    def record(key, output):
        captures[key] = output

    handles = []

    for key, name in (
        ("transform", "transform"), ("backbone", "backbone"), ("rpn", "rpn"),
        ("roi", "roi_heads.box_roi_pool"), ("head", "roi_heads.box_head"),
        ("predictor", "roi_heads.box_predictor"), ("rpn_head", "rpn.head"),
        ("layer1", "backbone.body.layer1"), ("layer2", "backbone.body.layer2"),
        ("layer3", "backbone.body.layer3"), ("layer4", "backbone.body.layer4"),
    ):
        handles.append(model.get_submodule(name).register_forward_hook(
            lambda _module, _inputs, output, key=key: record(key, output)))
    return captures, handles


def _head_artifacts(logits, deltas, categories, valid, threshold):
    # 背景和占位列参与归一化，仅对有效前景排名。
    scores_matrix = logits.detach().softmax(dim=-1)[:, valid]
    top_values, top_indices = scores_matrix.flatten().topk(min(12, scores_matrix.numel()))
    proposal_numbers = (top_indices // scores_matrix.shape[1]).tolist()
    class_positions = (top_indices % scores_matrix.shape[1]).tolist()
    class_scores = [{
        "proposalIndex": int(proposal_index), "classIndex": int(position),
        "label": categories[valid[position]],
        "labelZh": COCO_ZH_BY_LABEL.get(categories[valid[position]], categories[valid[position]]),
        "score": round(float(value), 4),
    } for proposal_index, position, value in zip(proposal_numbers, class_positions, top_values.tolist(), strict=True)]
    positive = scores_matrix > threshold
    cls = {
        "proposalCount": int(scores_matrix.shape[0]),
        "classCount": int(scores_matrix.shape[1]),
        "topScores": class_scores,
        "positiveCount": int(positive.sum()),
        "positiveRatio": float(positive.float().mean()) if positive.numel() else 0.0,
    }
    offsets = deltas.detach().reshape(len(deltas), len(categories), 4).cpu().numpy()
    delta_values = offsets[:, valid]
    sample = [delta_values[row, col] for row, col in zip(proposal_numbers[:6], class_positions[:6], strict=True)]
    reg = {
        "proposalCount": int(delta_values.shape[0]),
        "stats": {
            "meanAbs": float(np.abs(delta_values).mean()) if delta_values.size else 0.0,
            "maxAbs": float(np.abs(delta_values).max()) if delta_values.size else 0.0,
            "decodedField": "分类别框回归偏移 (dx, dy, dw, dh)",
        },
        "sample": [[round(float(value), 4) for value in row] for row in sample],
        "sources": class_scores[:6],
    }
    return cls, reg


def _top_objectness(levels):
    import torch

    scores = torch.cat([level.flatten() for level in levels])
    return [round(v, 4) for v in scores.topk(min(12, scores.numel())).values.sigmoid().tolist()]


def _preview(image, boxes, resized):
    from torchvision.models.detection.transform import resize_boxes
    from torchvision.ops import clip_boxes_to_image

    size = image.shape[:2]
    shown = resize_boxes(boxes[:MAX_PROPOSAL_PREVIEW].cpu(), resized, size)
    shown = clip_boxes_to_image(shown, size).numpy()
    rectangles = [[x, y, u - x, v - y] for x, y, u, v in shown]
    return {"boxes": shown.tolist(), "imageBase64": explain.draw_candidates(image, rectangles)["imageBase64"]}


def _roi_candidates(head, proposals, logits, deltas, size):
    # 复用 Torchvision 的解码与筛选算子，从同次前向产物还原截断前的 RoI 候选。
    from torchvision.ops import boxes as ops

    decoded = head.box_coder.decode(deltas, [proposals])
    boxes = ops.clip_boxes_to_image(decoded, size)
    scores = logits.softmax(dim=-1)
    rows, columns = (scores[:, 1:] > head.score_thresh).nonzero(as_tuple=True)
    labels = columns + 1
    boxes, scores = boxes[rows, labels], scores[rows, labels]
    valid = ops.remove_small_boxes(boxes, min_size=1e-2)
    boxes = boxes[valid]
    keep = ops.batched_nms(boxes, scores[valid], labels[valid], head.nms_thresh)
    return boxes, keep.tolist()


def detect(image, params, definition, weights, model, device, started, decode_ms):
    import torch

    height, width = image.shape[:2]
    preprocess_started = perf_counter()
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    tensor = torch.from_numpy(rgb).permute(2, 0, 1).contiguous()
    preprocess_transform = weights.transforms()
    normalized = preprocess_transform(tensor)
    preprocess_ms = (perf_counter() - preprocess_started) * 1000

    roi_heads = model.roi_heads
    roi_heads.score_thresh = float(params["scoreThreshold"])
    roi_heads.nms_thresh = float(params["nmsThreshold"])
    roi_heads.detections_per_img = int(params["maxDetections"])

    captures, handles = _capture_hooks(model)
    try:
        registry.synchronize(torch, device)
        inference_started = perf_counter()
        with torch.inference_mode():
            outputs = model([normalized.to(device)])
        device_outputs = outputs[0]
        if device_outputs["boxes"].device.type != device:
            raise RuntimeError("检测输出设备与请求设备不一致")
        registry.synchronize(torch, device)
        inference_ms = (perf_counter() - inference_started) * 1000
    finally:
        for handle in handles:
            handle.remove()

    postprocess_started = perf_counter()
    categories = weights.meta["categories"]
    valid = [index for index, name in enumerate(categories) if name not in ("N/A", "__background__")]
    tv_to_coco = {tv: coco for coco, tv in enumerate(valid)}

    boxes = device_outputs["boxes"].detach().cpu().numpy()
    labels = device_outputs["labels"].detach().cpu().numpy()
    scores = device_outputs["scores"].detach().cpu().numpy()
    detections = []
    for box, label, score in zip(boxes, labels, scores, strict=True):
        label = int(label)
        if label not in tv_to_coco:
            continue
        class_index = tv_to_coco[label]
        x1, y1, x2, y2 = (float(value) for value in box)
        x1, y1 = max(0.0, x1), max(0.0, y1)
        x2, y2 = min(float(width), x2), min(float(height), y2)
        if x2 <= x1 or y2 <= y1:
            continue
        name = categories[label]
        detections.append({
            "box": [x1, y1, x2, y2], "classIndex": class_index, "label": name,
            "labelZh": COCO_ZH_BY_LABEL.get(name, name), "score": round(float(score), 4),
        })
    detections.sort(key=lambda entry: entry["score"], reverse=True)

    features = captures.get("backbone")
    image_list = captures.get("transform")[0]
    proposals = captures.get("rpn")[0][0]
    pooled = captures.get("roi")
    head_features = captures.get("head")
    logits, deltas = captures.get("predictor")
    layer_entries = [(artifact_id, label, layer_name, captures.get(key))
                     for artifact_id, label, layer_name, key in (
                         ("layer1", "Layer1 残差阶段 (C2)", "backbone.body.layer1", "layer1"),
                         ("layer2", "Layer2 残差阶段 (C3)", "backbone.body.layer2", "layer2"),
                         ("layer3", "Layer3 残差阶段 (C4)", "backbone.body.layer3", "layer3"),
                         ("layer4", "Layer4 残差阶段 (C5)", "backbone.body.layer4", "layer4"),
                     )]
    backbone = explain.feature_set(torch, layer_entries)

    fpn_levels = []
    if isinstance(features, dict):
        strides = {"0": 4, "1": 8, "2": 16, "3": 32, "pool": 64}
        for key, tensor_value in features.items():
            stride = strides.get(str(key), 0)
            level_name = "P6" if key == "pool" else f"P{int(np.log2(stride)) if stride else key}"
            fpn_levels.append(explain.feature_summary(
                torch, f"fpn-{key}", f"{level_name} · 步长 {stride}",
                f"backbone.fpn.{key}", tensor_value))
    fpn = {"levels": fpn_levels, "outputChannels": 256, "resize": {
        "minSize": model.transform.min_size[0], "maxSize": model.transform.max_size,
    }}

    resized = image_list.image_sizes[0]
    objectness, _ = captures["rpn_head"]
    anchor_generator = model.rpn.anchor_generator
    anchors_per_location = list(anchor_generator.num_anchors_per_location())
    proposal_overlay = _preview(image, proposals, resized)
    rpn = {
        "proposalCount": len(proposals),
        "anchorCount": sum(level.numel() for level in objectness),
        "anchorsPerLocation": anchors_per_location,
        "anchorSizes": list(anchor_generator.sizes),
        "anchorAspectRatios": list(anchor_generator.aspect_ratios),
        "scoreThreshold": float(model.rpn.score_thresh),
        "nmsThreshold": float(model.rpn.nms_thresh),
        "postNmsTopN": int(model.rpn.post_nms_top_n()),
        "preNmsTopN": int(model.rpn.pre_nms_top_n()),
        "topObjectness": _top_objectness(objectness),
        **proposal_overlay,
    }

    roi = {
        "pooledShape": [int(size) for size in pooled.shape],
        "proposalCount": int(pooled.shape[0]),
        "spatialSize": [int(size) for size in pooled.shape[2:]],
        "channels": int(pooled.shape[1]),
        "summary": explain.feature_summary(torch, "roi-pooled", "对齐后区域特征", "roi_heads.box_roi_pool",
                                            pooled.mean(dim=0, keepdim=True)),
        "headFeature": explain.feature_summary(torch, "roi-head", "双头共享全连接特征", "roi_heads.box_head",
                                                head_features.unsqueeze(-1).unsqueeze(-1)),
    }

    cls, reg = _head_artifacts(logits, deltas, categories, valid, roi_heads.score_thresh)
    with torch.inference_mode():
        candidates, kept = _roi_candidates(roi_heads, proposals, logits, deltas, resized)
    before = _preview(image, candidates, resized)

    final_overlay = explain.draw_detections(image, detections)
    resized_bgr = cv2.resize(image, (int(resized[1]), int(resized[0])), interpolation=cv2.INTER_LINEAR)
    preprocess_preview = explain.png_base64(explain.resize_to_max(resized_bgr, 640)[0])
    nms = {
        "before": len(candidates),
        "keptIndices": kept,
        "after": len(detections),
        "iouThreshold": float(params["nmsThreshold"]),
        "scoreThreshold": float(params["scoreThreshold"]),
        "beforeImageBase64": before["imageBase64"],
        "afterImageBase64": final_overlay["imageBase64"],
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
                "tensorShape": [int(size) for size in normalized.shape],
                "resizedShape": [int(size) for size in image_list.tensors.shape],
                "mean": [float(value) for value in model.transform.image_mean],
                "std": [float(value) for value in model.transform.image_std],
                "channelStats": explain.channel_stats(torch, normalized),
                "minSize": int(model.transform.min_size[0]),
                "maxSize": int(model.transform.max_size),
                "imageBase64": preprocess_preview,
            },
            "backbone": {"stages": backbone, "residualStages": 4},
            "fpn": fpn,
            "rpn": rpn,
            "roi": roi,
            "cls": cls,
            "reg": reg,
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
