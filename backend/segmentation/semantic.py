"""语义分割模型共用的预处理、类别占比与掩码产物。"""

import cv2
import numpy as np

from . import explain, labels


def preprocess(image, weights):
    import torch
    import torchvision.transforms.functional as functional

    transform = weights.transforms()
    height, width = image.shape[:2]
    rgb = torch.from_numpy(cv2.cvtColor(image, cv2.COLOR_BGR2RGB)).permute(2, 0, 1)
    resized = functional.resize(
        rgb, list(transform.resize_size), transform.interpolation, antialias=True)
    unit = functional.convert_image_dtype(resized, torch.float32)
    normalized = functional.normalize(unit, transform.mean, transform.std)
    preview, _ = explain.resize_to_max(cv2.cvtColor(resized.permute(1, 2, 0).numpy(), cv2.COLOR_RGB2BGR), 520)
    return normalized, {
        "tensorShape": [int(size) for size in normalized.shape],
        "resizedShape": [int(size) for size in resized.shape],
        "mean": [float(value) for value in transform.mean],
        "std": [float(value) for value in transform.std],
        "channelStats": explain.channel_stats(torch, unit),
        "imageBase64": explain.png_base64(preview),
        "sourceWidth": width,
        "sourceHeight": height,
    }


def output_logits(output):
    return output["out"] if isinstance(output, dict) else output


def class_scores(torch, logits, weights):
    probabilities = logits[0].softmax(dim=0)
    means = probabilities.mean(dim=(1, 2))
    values, indices = means.topk(min(6, means.shape[0]))
    scores = []
    for index, value in zip(indices.tolist(), values.tolist(), strict=True):
        category = labels.voc_class(index)
        scores.append({**category, "score": round(float(value), 6)})
    return {
        "shape": [int(size) for size in logits.shape],
        "topClasses": scores,
        "classCount": int(logits.shape[1]),
        "categories": weights.meta["categories"],
    }


def mask_payload(image, logits, weights, preview_side=explain.MAX_PREVIEW_SIDE):
    height, width = image.shape[:2]
    import torch

    low_res_index = logits.argmax(dim=1)[0].to(torch.uint8).cpu().numpy()
    index_map = cv2.resize(low_res_index, (width, height), interpolation=cv2.INTER_NEAREST)
    categories = weights.meta["categories"]
    shares = explain.class_shares(index_map, len(categories))
    classes = []
    for item in shares:
        category = labels.voc_class(item["index"])
        classes.append({**category, "pixelCount": item["pixelCount"], "share": item["share"]})
    foreground_share = float(1 - (classes[0]["share"] if classes else 0))

    preview_index, _ = explain.resize_to_max(index_map, preview_side)
    original_preview, _ = explain.resize_to_max(image, preview_side)
    palette = labels.VOC_PALETTE_RGB
    class_masks = {
        str(item["index"]): explain.png_base64(explain.rgba_mask(preview_index, palette, target=item["index"]))
        for item in classes if item["pixelCount"] > 0
    }
    full_mask = explain.rgba_mask(preview_index, palette)
    edges = explain.boundary_overlay(original_preview, preview_index)
    return {
        "kind": "semantic",
        "classes": classes,
        "palette": [list(color) for color in palette],
        "originalPreviewBase64": explain.png_base64(original_preview),
        "fullMaskBase64": explain.png_base64(full_mask),
        "classMasks": class_masks,
        "edgesBase64": explain.png_base64(edges),
        "indexMapBase64": explain.png_base64(index_map),
        "foregroundShare": foreground_share,
        "allBackground": foreground_share <= 0,
        "width": width,
        "height": height,
        "previewWidth": original_preview.shape[1],
        "previewHeight": original_preview.shape[0],
        "message": None if foreground_share > 0 else "本次分割全部为背景，未分出前景类别。可换用目标更清晰的图像。",
    }


def deep_result(definition, device, params, image, timing_ms, artifacts, message=None):
    height, width = image.shape[:2]
    mask = artifacts["semantic"]
    return {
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
        "classes": mask["classes"],
        "foregroundShare": mask["foregroundShare"],
        "allBackground": mask["allBackground"],
        "message": message or mask["message"],
        "artifacts": artifacts,
        "timingMs": timing_ms,
    }


def synchronize(torch, device):
    if device == "cuda":
        torch.cuda.synchronize()
    elif device == "mps":
        torch.mps.synchronize()
