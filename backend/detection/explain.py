"""目标检测共用的预览图、特征摘要与检测框绘制。"""

import base64

import cv2
import numpy as np

MAX_PREVIEW_SIDE = 960
FEATURE_PREVIEW_SIZE = 112
CHANNELS = ("R", "G", "B")


def png_base64(image):
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise RuntimeError("无法编码目标检测预览图")
    return base64.b64encode(encoded).decode("ascii")


def resize_to_max(image, max_side=MAX_PREVIEW_SIDE):
    height, width = image.shape[:2]
    scale = min(1.0, max_side / max(height, width))
    if scale >= 1.0:
        return image.copy(), 1.0
    return cv2.resize(image, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA), scale


def box_color(class_index):
    hue = (int(class_index) * 37) % 180
    pixel = np.uint8([[[hue, 210, 255]]])
    blue, green, red = cv2.cvtColor(pixel, cv2.COLOR_HSV2BGR)[0, 0]
    return int(blue), int(green), int(red)


def _font_scale(image):
    height, width = image.shape[:2]
    return max(0.45, min(1.0, min(height, width) / 900))


def draw_detections(image, detections, max_side=MAX_PREVIEW_SIDE):
    preview, scale = resize_to_max(image, max_side)
    thickness = max(2, round(max(preview.shape[:2]) / 400))
    font = _font_scale(preview)
    for detection in detections:
        x1, y1, x2, y2 = (round(value * scale) for value in detection["box"])
        color = box_color(detection.get("classIndex", 0))
        cv2.rectangle(preview, (x1, y1), (x2, y2), color, thickness)
        caption = f"{detection.get('label', 'object')} {detection.get('score', 0):.2f}"
        (tw, th), baseline = cv2.getTextSize(caption, cv2.FONT_HERSHEY_SIMPLEX, font, 1)
        top = max(0, y1 - th - baseline - 2)
        cv2.rectangle(preview, (x1, top), (x1 + tw + 6, y1), color, -1)
        cv2.putText(preview, caption, (x1 + 3, y1 - baseline - 1), cv2.FONT_HERSHEY_SIMPLEX,
                    font, (255, 255, 255), 1, cv2.LINE_AA)
    height, width = image.shape[:2]
    return {
        "imageBase64": png_base64(preview),
        "width": width,
        "height": height,
        "previewWidth": preview.shape[1],
        "previewHeight": preview.shape[0],
        "previewScale": scale,
        "boxes": [list(detection["box"]) for detection in detections],
    }


def draw_candidates(image, boxes, max_side=MAX_PREVIEW_SIDE, limit=200):
    preview, scale = resize_to_max(image, max_side)
    thickness = max(1, round(max(preview.shape[:2]) / 700))
    for x, y, width, height in boxes[:limit]:
        cv2.rectangle(preview, (round(x * scale), round(y * scale)),
                      (round((x + width) * scale), round((y + height) * scale)), (88, 170, 90), thickness)
    return {
        "imageBase64": png_base64(preview),
        "previewWidth": preview.shape[1],
        "previewHeight": preview.shape[0],
        "previewScale": scale,
        "shown": min(len(boxes), limit),
    }


def histogram(values, bins, minimum=None, maximum=None):
    values = np.asarray(values, dtype=np.float64).ravel()
    if values.size == 0:
        return {"edges": [], "counts": []}
    low = float(values.min()) if minimum is None else minimum
    high = float(values.max()) if maximum is None else maximum
    if high - low < 1e-9:
        high = low + 1e-6
    counts, edges = np.histogram(values, bins=bins, range=(low, high))
    return {
        "edges": [round(float(edge), 4) for edge in edges],
        "counts": [int(count) for count in counts],
    }


def distribution(torch, values, dim):
    return torch.stack((
        values.amin(dim=dim), values.amax(dim=dim),
        values.mean(dim=dim), values.std(dim=dim, correction=0),
    ), dim=-1).tolist()


def heatmap(values, size, interpolation=cv2.INTER_NEAREST):
    low, high = values.min(), values.max()
    span = high - low
    scale = span if span > 1e-9 else 1.0
    gray = ((values - low) / scale * 255).round().astype(np.uint8)
    pixels = cv2.resize(gray, size, interpolation=interpolation)
    return cv2.applyColorMap(pixels, cv2.COLORMAP_JET)


def feature_summary(torch, artifact_id, label, layer_name, tensor, preview_size=FEATURE_PREVIEW_SIZE):
    """把特征张量压缩成前端可展示的统计、均值热力图与高响应通道拼图。"""
    values = tensor.detach().float().cpu()
    if values.ndim == 4:
        values = values[0]
    if values.ndim != 3:
        raise ValueError("特征张量必须为 [C, H, W] 或 [1, C, H, W]")
    channels = values.shape[0]
    minimum, maximum, mean, std = distribution(torch, values, (0, 1, 2))
    indices = values.abs().mean(dim=(1, 2)).topk(min(4, channels)).indices
    average = heatmap(values.mean(dim=0).numpy(), (preview_size, preview_size))
    tiles = np.full((2 * preview_size + 2, 2 * preview_size + 2, 3), 255, dtype=np.uint8)
    for position, index in enumerate(indices):
        row, col = divmod(position, 2)
        y, x = row * (preview_size + 2), col * (preview_size + 2)
        tiles[y:y + preview_size, x:x + preview_size] = heatmap(
            values[index].numpy(), (preview_size, preview_size))
    return {
        "id": artifact_id,
        "label": label,
        "layerName": layer_name,
        "shape": [int(size) for size in values.shape],
        "activationSummary": {
            "min": minimum, "max": maximum, "mean": mean, "std": std,
            "activeRatio": float((values > 0).float().mean()),
        },
        "meanMapBase64": png_base64(average),
        "topChannelsBase64": png_base64(tiles),
        "topChannelIndices": [int(index) for index in indices],
    }


def feature_set(torch, entries):
    """entries: [(id, label, layerName, tensor)]，跳过 None 项。"""
    return [feature_summary(torch, *entry) for entry in entries if entry[3] is not None]


def channel_stats(torch, tensor):
    return {
        channel: dict(zip(("min", "max", "mean", "std"), stats, strict=True))
        for channel, stats in zip(CHANNELS, distribution(torch, tensor, (1, 2)), strict=True)
    }
