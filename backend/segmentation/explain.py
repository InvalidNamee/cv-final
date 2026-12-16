"""图像分割共用的预览、特征摘要与掩码绘制。"""

import base64

import cv2
import numpy as np

MAX_PREVIEW_SIDE = 960
FEATURE_PREVIEW_SIZE = 112
CHANNELS = ("R", "G", "B")


def png_base64(image):
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise RuntimeError("无法编码分割预览图")
    return base64.b64encode(encoded).decode("ascii")


def resize_to_max(image, max_side=MAX_PREVIEW_SIDE):
    height, width = image.shape[:2]
    scale = min(1.0, max_side / max(height, width))
    if scale >= 1.0:
        return image.copy(), 1.0
    return cv2.resize(image, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_NEAREST), scale


def preview_payload(image, max_side=MAX_PREVIEW_SIDE):
    preview, scale = resize_to_max(image, max_side)
    height, width = image.shape[:2]
    return {
        "imageBase64": png_base64(preview),
        "width": width,
        "height": height,
        "previewWidth": preview.shape[1],
        "previewHeight": preview.shape[0],
        "previewScale": scale,
    }


def histogram(values, bins, minimum=None, maximum=None):
    values = np.asarray(values, dtype=np.float64).ravel()
    low = float(values.min()) if minimum is None else minimum
    high = float(values.max()) if maximum is None else maximum
    if high - low < 1e-9:
        high = low + 1e-6
    counts, edges = np.histogram(values, bins=bins, range=(low, high))
    return {
        "edges": [round(float(edge), 3) for edge in edges],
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
    return [feature_summary(torch, *entry) for entry in entries if entry[3] is not None]


def channel_stats(torch, tensor):
    return {
        channel: dict(zip(("min", "max", "mean", "std"), stats, strict=True))
        for channel, stats in zip(CHANNELS, distribution(torch, tensor, (1, 2)), strict=True)
    }


def class_shares(index_map, class_count):
    counts = np.bincount(index_map.astype(np.int64).ravel(), minlength=class_count)[:class_count]
    total = int(counts.sum()) or 1
    return [{
        "index": index,
        "pixelCount": int(count),
        "share": float(count / total),
    } for index, count in enumerate(counts.tolist())]


def colorize(index_map, palette_rgb):
    palette = np.array([[color[2], color[1], color[0]] for color in palette_rgb], dtype=np.uint8)
    return palette[index_map]


def rgba_mask(index_map, palette_rgb, target=None, color=None):
    height, width = index_map.shape
    rgba = np.zeros((height, width, 4), dtype=np.uint8)
    if target is None:
        for index, rgb in enumerate(palette_rgb):
            mask = index_map == index
            if mask.any():
                rgba[mask] = [rgb[2], rgb[1], rgb[0], 255]
    else:
        mask = index_map == target
        rgb = color or palette_rgb[target]
        rgba[mask] = [rgb[2], rgb[1], rgb[0], 255]
    return rgba


def overlay_rgba(image, rgba, alpha=0.55):
    """把 RGBA 掩码按透明度叠到 BGR 原图上。"""
    color = rgba[:, :, :3].astype(np.float32)
    mask = (rgba[:, :, 3:4] / 255.0) * alpha
    composed = image.astype(np.float32) * (1 - mask) + color * mask
    return np.clip(composed, 0, 255).astype(np.uint8)


def boundary_map(index_map):
    boundaries = np.zeros(index_map.shape, dtype=bool)
    boundaries[:-1, :] |= index_map[:-1, :] != index_map[1:, :]
    boundaries[:, :-1] |= index_map[:, :-1] != index_map[:, 1:]
    boundaries[-1, :] |= boundaries[-2, :]
    boundaries[:, -1] |= boundaries[:, -2]
    return boundaries


def boundary_overlay(image, index_map, color=(255, 255, 255)):
    overlay = image.copy()
    overlay[boundary_map(index_map)] = color
    return overlay
