import base64
from contextlib import contextmanager
from dataclasses import asdict

import cv2
import numpy as np
from fastapi import HTTPException


MAX_RESIZED_SIDE = 8192
FEATURE_PREVIEW_SIZE = 112
CHANNELS = ("R", "G", "B")


def png_base64(image):
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise RuntimeError("无法编码分类预览图")
    return base64.b64encode(encoded).decode("ascii")


def distribution(torch, values, dim):
    return torch.stack((
        values.amin(dim=dim), values.amax(dim=dim),
        values.mean(dim=dim), values.std(dim=dim, correction=0),
    ), dim=-1).tolist()


def channel_stats(torch, tensor):
    return {
        channel: dict(zip(("min", "max", "mean", "std"), stats, strict=True))
        for channel, stats in zip(CHANNELS, distribution(torch, tensor, (1, 2)), strict=True)
    }


def preprocess_image(image, torch, functional, transform):
    height, width = image.shape[:2]
    short_edge = transform.resize_size[0]
    if max(height, width) * short_edge // min(height, width) > MAX_RESIZED_SIDE:
        raise HTTPException(413, "图像长宽比过大，缩放后长边不能超过 8192 像素")

    rgb = torch.from_numpy(cv2.cvtColor(image, cv2.COLOR_BGR2RGB)).permute(2, 0, 1)
    resized = functional.resize(rgb, transform.resize_size, transform.interpolation, antialias=transform.antialias)
    crop = functional.center_crop(resized, transform.crop_size)
    unit_range = functional.convert_image_dtype(crop, torch.float32)
    normalized = functional.normalize(unit_range, transform.mean, transform.std)
    tensor = normalized.unsqueeze(0)
    crop_bgr = cv2.cvtColor(crop.permute(1, 2, 0).numpy(), cv2.COLOR_RGB2BGR)
    return tensor, crop_bgr, {
        "cropImageBase64": png_base64(crop_bgr),
        "tensorShape": list(tensor.shape),
        "mean": list(transform.mean),
        "std": list(transform.std),
        "rawStats": channel_stats(torch, unit_range),
        "normalizedStats": channel_stats(torch, normalized),
    }


@contextmanager
def capture_outputs(model, layers, input_stages=()):
    outputs = {}
    handles = []
    try:
        for layer in dict.fromkeys(layers):
            def record(_module, _inputs, output, name=layer):
                outputs[name] = output[0] if isinstance(output, tuple) else output

            handles.append(model.get_submodule(layer).register_forward_hook(record))
        for stage in input_stages:
            def record_input(_module, inputs, key=stage.id):
                outputs[key] = inputs[0].detach()

            handles.append(model.get_submodule(stage.layerName).register_forward_pre_hook(record_input))
        yield outputs
    finally:
        for handle in handles:
            handle.remove()
        outputs.clear()


def spatial_features(tensor, definition):
    if tensor.ndim == 3:
        return tensor[:, 1:, :].transpose(1, 2).unflatten(-1, definition.token_grid)
    return tensor


def heatmap(torch, values, size, interpolation):
    low, high = values.amin(), values.amax()
    span = high - low
    scale = torch.where(span > 0, span, 1)
    gray = ((values - low) / scale * 255).round().to(torch.uint8).cpu().numpy()
    pixels = cv2.resize(gray, size, interpolation=interpolation)
    return cv2.applyColorMap(pixels, cv2.COLORMAP_JET)


def stage_summary(torch, definition, stage, output):
    spatial = spatial_features(output.detach(), definition)
    channels = spatial[0]
    minimum, maximum, mean, std = distribution(torch, channels, (0, 1, 2))
    active = (channels > 0).float().mean().item()
    indices = channels.abs().mean(dim=(1, 2)).topk(min(4, channels.shape[0])).indices
    size = (FEATURE_PREVIEW_SIZE, FEATURE_PREVIEW_SIZE)
    average = heatmap(torch, channels.mean(dim=0), size, cv2.INTER_NEAREST)
    tiles = np.full((2 * size[1] + 2, 2 * size[0] + 2, 3), 255, dtype=np.uint8)
    for index, channel in enumerate(channels.index_select(0, indices)):
        row, col = divmod(index, 2)
        y, x = row * (size[1] + 2), col * (size[0] + 2)
        tiles[y:y + size[1], x:x + size[0]] = heatmap(torch, channel, size, cv2.INTER_NEAREST)
    return {
        **asdict(stage),
        "shape": list(spatial.shape),
        "activationSummary": {"min": minimum, "max": maximum, "mean": mean, "std": std, "activeRatio": active},
        "meanMapBase64": png_base64(average),
        "topChannelsBase64": png_base64(tiles),
        "topChannelIndices": indices.tolist(),
    }


def feature_maps(torch, definition, outputs):
    feature = outputs[definition.global_layer].detach()
    vector = feature[:, 0, :] if definition.token_grid else feature.flatten(1)
    norm, mean, std, active = torch.stack((
        vector.norm(), vector.mean(), vector.std(correction=0), (vector > 0).float().mean(),
    )).tolist()
    flat = vector[0].detach().float().cpu().numpy()
    low = float(flat.min()) if flat.size else 0.0
    high = float(flat.max()) if flat.size else 0.0
    hist_high = high if high - low > 1e-9 else low + 1e-6
    counts, _ = np.histogram(flat, bins=24, range=(low, hist_high))
    peak = int(counts.max()) or 1
    activation_bins = [round(int(c) / peak, 4) for c in counts.tolist()]
    return {
        "stages": [stage_summary(torch, definition, stage, outputs[stage.layerName]) for stage in definition.stages],
        "detailNodes": {
            node.id: stage_summary(torch, definition, node, outputs[node.layerName])
            for node in definition.detail_nodes
        },
        "globalFeature": {
            "layerName": definition.global_layer, "shape": list(vector.shape),
            "l2Norm": norm, "mean": mean, "std": std, "activeRatio": active,
            "activationBins": activation_bins,
            "histRange": [round(low, 4), round(high, 4)],
        },
    }


def grad_cam(torch, definition, output, logits, target, crop_bgr):
    (gradient,) = torch.autograd.grad(logits[0, target], output)
    spatial = spatial_features(output.detach(), definition)
    gradient = spatial_features(gradient, definition)
    weights = gradient.mean(dim=(2, 3), keepdim=True)
    saliency = (spatial * weights).sum(dim=1).relu()[0]
    height, width = crop_bgr.shape[:2]
    colored = heatmap(torch, saliency, (width, height), cv2.INTER_LINEAR)
    overlay = cv2.addWeighted(crop_bgr, 0.55, colored, 0.45, 0)
    return {
        "method": "grad-cam",
        "layerName": definition.grad_cam_layer,
        "targetClassIndex": target,
        "heatmapBase64": png_base64(colored),
        "overlayBase64": png_base64(overlay),
    }
