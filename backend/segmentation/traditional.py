"""传统图像分割：阈值、分水岭与颜色 K-Means。"""

from time import perf_counter

import cv2
import numpy as np

from . import explain, registry
from .labels import VOC_PALETTE_RGB

BINARY_PALETTE = ((0, 0, 0), (230, 90, 70))


def base_result(definition, params, image, started, decode_ms):
    height, width = image.shape[:2]
    return {
        "algorithm": definition.id,
        "name": definition.name,
        "family": definition.family,
        "group": definition.group,
        "paradigm": definition.paradigm,
        "labelSpace": definition.label_space,
        "backend": "cpu",
        "deviceFallback": None,
        "params": params,
        "input": {"width": width, "height": height},
        "classes": [],
        "foregroundShare": 0.0,
        "allBackground": False,
        "message": None,
        "artifacts": {},
        "timingMs": {
            "decodeMs": decode_ms, "preprocessMs": 0.0, "inferenceMs": 0.0,
            "postprocessMs": 0.0, "totalMs": (perf_counter() - started) * 1000,
        },
    }


def _probe_points(mask, gray, threshold_values):
    height, width = gray.shape
    points = [(width // 2, height // 2), (width // 4, height // 3), (width * 3 // 4, height * 3 // 4)]
    darkest = np.unravel_index(np.argmin(gray), gray.shape)
    brightest = np.unravel_index(np.argmax(gray), gray.shape)
    points.extend([(int(darkest[1]), int(darkest[0])), (int(brightest[1]), int(brightest[0]))])
    probes = []
    seen = set()
    for x, y in points:
        if (x, y) in seen or not (0 <= x < width and 0 <= y < height):
            continue
        seen.add((x, y))
        probes.append({
            "x": int(x), "y": int(y),
            "gray": int(gray[y, x]),
            "threshold": int(threshold_values[y, x]),
            "foreground": bool(mask[y, x] > 0),
        })
    return probes


def threshold(image, params, started, decode_ms):
    definition = registry.METHODS["threshold"]
    result = base_result(definition, params, image, started, decode_ms)
    preprocess_started = perf_counter()
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    counts = cv2.calcHist([gray], [0], None, [256], [0, 256]).ravel()
    histogram = {
        "edges": list(range(257)),
        "counts": [int(value) for value in counts.tolist()],
    }
    preprocess_ms = (perf_counter() - preprocess_started) * 1000
    mode = params["mode"]

    inference_started = perf_counter()
    source = {"mode": mode}
    if mode == "fixed":
        applied = int(params["threshold"])
        _, mask = cv2.threshold(gray, applied, 255, cv2.THRESH_BINARY)
        threshold_values = np.full(gray.shape, applied, dtype=np.int16)
        source.update({"kind": "fixed", "threshold": applied})
    elif mode == "otsu":
        applied, mask = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
        applied = int(round(applied))
        threshold_values = np.full(gray.shape, applied, dtype=np.int16)
        candidates = _otsu_candidates(counts)
        source.update({
            "kind": "otsu", "threshold": applied,
            "candidates": candidates,
            "varianceAtThreshold": next(
                (item["variance"] for item in candidates if item["threshold"] == applied), None),
        })
    else:
        block_size = int(params["blockSize"])
        offset = int(params["offsetC"])
        mask = cv2.adaptiveThreshold(
            gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY, block_size, offset)
        mean = cv2.blur(gray, (block_size, block_size), borderType=cv2.BORDER_REPLICATE)
        threshold_values = mean.astype(np.int16) - offset
        recomputed = (gray.astype(np.int16) > threshold_values).astype(np.uint8) * 255
        mismatch = int((recomputed != mask).sum())
        source.update({
            "kind": "adaptive", "blockSize": block_size, "offsetC": offset,
            "localMeanMin": int(mean.min()), "localMeanMax": int(mean.max()),
            "thresholdMin": int(threshold_values.min()), "thresholdMax": int(threshold_values.max()),
            "mismatchPixels": mismatch,
            # 无损 PNG 的 RGB 分量依次表示灰度、局部均值、实际二值结果。
            "pixelDataBase64": explain.png_base64(cv2.merge((mask, mean, gray))),
            "thresholdMapBase64": explain.png_base64(_threshold_heatmap(threshold_values)),
        })
    inference_ms = (perf_counter() - inference_started) * 1000

    postprocess_started = perf_counter()
    foreground = float((mask > 0).mean())
    overlay = image.copy()
    overlay[mask > 0] = (0.5 * overlay[mask > 0] + 0.5 * np.array(BINARY_PALETTE[1])).astype(np.uint8)
    gray_preview, _ = explain.resize_to_max(gray)
    preview, scale = explain.resize_to_max(image)
    mask_preview, _ = explain.resize_to_max(mask)
    overlay_preview, _ = explain.resize_to_max(overlay)
    probes = _probe_points(mask, gray, threshold_values)
    result.update({
        "classes": [
            {"index": 0, "label": "background", "labelZh": "背景", "color": list(BINARY_PALETTE[0]),
             "pixelCount": int((mask == 0).sum()), "share": 1 - foreground},
            {"index": 1, "label": "foreground", "labelZh": "前景", "color": list(BINARY_PALETTE[1]),
             "pixelCount": int((mask > 0).sum()), "share": foreground},
        ],
        "foregroundShare": foreground,
        "allBackground": foreground <= 0,
        "artifacts": {
            "gray": {
                "imageBase64": explain.png_base64(gray_preview),
                "histogram": histogram,
                "stats": {
                    "min": int(gray.min()), "max": int(gray.max()),
                    "mean": round(float(gray.mean()), 3), "std": round(float(gray.std()), 3),
                },
            },
            "source": source,
            "mask": {
                "imageBase64": explain.png_base64(mask_preview),
                "foregroundShare": foreground,
                "probes": probes,
            },
            "result": {
                "kind": "binary",
                "originalPreviewBase64": explain.png_base64(preview),
                "maskBase64": explain.png_base64(mask_preview),
                "overlayBase64": explain.png_base64(overlay_preview),
                "foregroundShare": foreground,
                "backgroundShare": 1 - foreground,
                "probes": probes,
                "width": int(image.shape[1]),
                "height": int(image.shape[0]),
                "previewWidth": preview.shape[1],
                "previewHeight": preview.shape[0],
                "previewScale": scale,
            },
        },
    })
    if result["allBackground"]:
        result["message"] = "当前阈值下全部像素判为背景，可调整阈值或改用其他模式。"
    result["timingMs"].update({
        "preprocessMs": preprocess_ms,
        "inferenceMs": inference_ms,
        "postprocessMs": (perf_counter() - postprocess_started) * 1000,
        "totalMs": (perf_counter() - started) * 1000,
    })
    return result


def _otsu_candidates(counts):
    counts = counts.astype(np.float64)
    total = counts.sum()
    levels = np.arange(256, dtype=np.float64)
    weight = np.cumsum(counts)
    sum_total = float((counts * levels).sum())
    candidates = []
    for threshold in range(0, 255):
        weight0 = weight[threshold]
        weight1 = total - weight0
        if weight0 <= 0 or weight1 <= 0:
            continue
        sum0 = float((counts[:threshold + 1] * levels[:threshold + 1]).sum())
        mean0 = sum0 / weight0
        mean1 = (sum_total - sum0) / weight1
        variance = (weight0 / total) * (weight1 / total) * (mean0 - mean1) ** 2
        candidates.append({"threshold": threshold, "variance": round(float(variance), 4)})
    return candidates


def _threshold_heatmap(threshold_values):
    low, high = float(threshold_values.min()), float(threshold_values.max())
    span = high - low if high > low else 1.0
    gray = ((threshold_values - low) / span * 255).astype(np.uint8)
    return cv2.applyColorMap(gray, cv2.COLORMAP_TURBO)


def watershed(image, params, started, decode_ms):
    definition = registry.METHODS["watershed"]
    result = base_result(definition, params, image, started, decode_ms)
    preprocess_started = perf_counter()
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    preprocess_ms = (perf_counter() - preprocess_started) * 1000
    kernel_size = int(params["kernelSize"])
    iterations = int(params["dilateIterations"])
    ratio = float(params["seedRatio"])

    inference_started = perf_counter()
    otsu_threshold, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    kernel = np.ones((kernel_size, kernel_size), dtype=np.uint8)
    opened = cv2.morphologyEx(binary, cv2.MORPH_OPEN, kernel)
    distance = cv2.distanceTransform(opened, cv2.DIST_L2, 5)
    distance_max = float(distance.max())
    _, sure_fg = cv2.threshold(distance, ratio * distance_max, 255, cv2.THRESH_BINARY)
    sure_fg = sure_fg.astype(np.uint8)
    expanded = cv2.dilate(opened, kernel, iterations=iterations)
    sure_bg = cv2.bitwise_not(expanded)
    unknown = cv2.subtract(expanded, sure_fg)
    seeds, markers = cv2.connectedComponents(sure_fg)
    markers_before = markers + 1
    markers_before[unknown == 255] = 0
    markers = markers_before.copy()
    boundary = np.zeros(gray.shape, dtype=bool)
    region_count = max(seeds - 1, 0)
    if region_count:
        cv2.watershed(image, markers)
        boundary = markers == -1
        region_count = int(np.unique(markers[markers > 1]).size)
    inference_ms = (perf_counter() - inference_started) * 1000

    postprocess_started = perf_counter()
    preview, scale = explain.resize_to_max(image)
    gray_preview, _ = explain.resize_to_max(gray)
    opened_preview, _ = explain.resize_to_max(opened)
    binary_preview, _ = explain.resize_to_max(binary)
    distance_preview = _distance_preview(distance, preview.shape[:2])
    seed_preview = _mask_overlay_preview(image, sure_fg, (70, 90, 230), preview.shape[:2])
    background_preview = _mask_overlay_preview(image, sure_bg, (90, 170, 90), preview.shape[:2])
    unknown_preview = _mask_overlay_preview(image, unknown, (110, 180, 230), preview.shape[:2])
    marker_preview = _marker_preview(markers_before, preview.shape[:2])
    boundary_overlay = image.copy()
    boundary_overlay[boundary] = (0, 0, 255)
    boundary_preview, _ = explain.resize_to_max(boundary_overlay)
    region_image = _marker_preview(markers, preview.shape[:2])

    result.update({
        "message": None if region_count else "未生成前景种子：请降低前景种子比例、减小核大小或调整图像。",
        "allBackground": region_count == 0,
        "artifacts": {
            "gray": {"imageBase64": explain.png_base64(gray_preview),
                     "stats": {"min": int(gray.min()), "max": int(gray.max()),
                               "mean": round(float(gray.mean()), 3), "std": round(float(gray.std()), 3)}},
            "binary": {"imageBase64": explain.png_base64(binary_preview),
                       "otsuThreshold": int(round(otsu_threshold)),
                       "foregroundShare": float((binary > 0).mean())},
            "opened": {"imageBase64": explain.png_base64(opened_preview),
                       "kernelSize": kernel_size,
                       "foregroundShare": float((opened > 0).mean())},
            "distance": {"imageBase64": explain.png_base64(distance_preview), "maxDistance": round(distance_max, 3)},
            "seeds": {"imageBase64": explain.png_base64(seed_preview), "count": int(seeds - 1),
                      "ratio": ratio},
            "background": {"imageBase64": explain.png_base64(background_preview),
                           "iterations": iterations},
            "unknown": {"imageBase64": explain.png_base64(unknown_preview),
                        "share": float((unknown > 0).mean())},
            "markers": {"imageBase64": explain.png_base64(marker_preview),
                        "count": int(seeds - 1), "note": "标记副本，未知区为 0"},
            "boundary": {"kind": "regions",
                         "originalPreviewBase64": explain.png_base64(preview),
                         "boundaryOverlayBase64": explain.png_base64(boundary_preview),
                         "regionImageBase64": explain.png_base64(region_image),
                         "regionCount": region_count,
                         "boundaryPixels": int(boundary.sum()),
                         "width": int(image.shape[1]), "height": int(image.shape[0]),
                         "previewWidth": preview.shape[1], "previewHeight": preview.shape[0],
                         "previewScale": scale},
        },
    })
    result["timingMs"].update({
        "preprocessMs": preprocess_ms,
        "inferenceMs": inference_ms,
        "postprocessMs": (perf_counter() - postprocess_started) * 1000,
        "totalMs": (perf_counter() - started) * 1000,
    })
    return result


def _distance_preview(distance, size):
    normalized = cv2.normalize(distance, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    colored = cv2.applyColorMap(normalized, cv2.COLORMAP_MAGMA)
    return cv2.resize(colored, (size[1], size[0]), interpolation=cv2.INTER_NEAREST)


def _mask_overlay_preview(image, mask, color, size):
    overlay = image.copy()
    overlay[mask > 0] = color
    preview = cv2.resize(overlay, (size[1], size[0]), interpolation=cv2.INTER_NEAREST)
    return preview


def _marker_preview(markers, size):
    palette = np.random.default_rng(7).integers(40, 235, size=(int(markers.max()) + 2, 3), dtype=np.uint8)
    colored = palette[np.maximum(markers, 0)]
    colored[markers == -1] = (0, 0, 255)
    return cv2.resize(colored, (size[1], size[0]), interpolation=cv2.INTER_NEAREST)


def color_kmeans(image, params, started, decode_ms):
    definition = registry.METHODS["color_kmeans"]
    result = base_result(definition, params, image, started, decode_ms)
    preprocess_started = perf_counter()
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    samples = rgb.reshape(-1, 3).astype(np.float32)
    preprocess_ms = (perf_counter() - preprocess_started) * 1000
    clusters = int(params["clusters"])
    if clusters > samples.shape[0]:
        raise ValueError("聚类数不能超过像素总数")

    inference_started = perf_counter()
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 1.0)
    compactness, labels, centers = cv2.kmeans(
        samples, clusters, None, criteria, 3, cv2.KMEANS_PP_CENTERS)
    labels = labels.ravel().astype(np.int32)
    label_map = labels.reshape(rgb.shape[:2])
    counts = np.bincount(labels, minlength=clusters)
    inference_ms = (perf_counter() - inference_started) * 1000

    postprocess_started = perf_counter()
    centers_rgb = centers.astype(np.uint8)
    quantized_rgb = centers_rgb[labels].reshape(rgb.shape)
    quantized_bgr = cv2.cvtColor(quantized_rgb, cv2.COLOR_RGB2BGR)
    preview, scale = explain.resize_to_max(image)
    region_preview, _ = explain.resize_to_max(quantized_bgr)
    label_preview, _ = explain.resize_to_max(label_map.astype(np.uint8))
    colors = np.asarray(VOC_PALETTE_RGB[1:clusters + 1], dtype=np.uint8)
    pseudocolor = explain.png_base64(cv2.cvtColor(colors[label_preview], cv2.COLOR_RGB2BGR))
    total = int(labels.size)
    palette = [{
        "index": index, "color": centers_rgb[index].tolist(), "displayColor": colors[index].tolist(),
        "pixelCount": int(counts[index]), "share": float(counts[index] / total),
    } for index in range(clusters)]
    scatter = _scatter(rgb, labels, centers_rgb)
    result.update({
        "classes": [{
            "index": item["index"], "label": f"cluster-{item['index']}", "labelZh": f"颜色簇 {item['index']}",
            "color": item["color"], "pixelCount": item["pixelCount"], "share": item["share"],
        } for item in palette],
        "artifacts": {
            "samples": {
                "pixelCount": total, "sampleCount": len(scatter["points"]),
                "scatter": scatter, "imageBase64": explain.png_base64(preview),
            },
            "clusters": {
                "compactness": round(float(compactness), 3),
                "centers": palette,
                "labelsBase64": explain.png_base64(label_map.astype(np.uint8)),
                "pseudocolorBase64": pseudocolor,
                "iterationsMax": 20,
            },
            "regions": {
                "kind": "clusters",
                "pseudocolorBase64": pseudocolor,
                "originalPreviewBase64": explain.png_base64(preview),
                "regionImageBase64": explain.png_base64(region_preview),
                "centers": palette,
                "width": int(image.shape[1]), "height": int(image.shape[0]),
                "previewWidth": preview.shape[1], "previewHeight": preview.shape[0],
                "previewScale": scale,
            },
        },
    })
    result["timingMs"].update({
        "preprocessMs": preprocess_ms,
        "inferenceMs": inference_ms,
        "postprocessMs": (perf_counter() - postprocess_started) * 1000,
        "totalMs": (perf_counter() - started) * 1000,
    })
    return result


def _scatter(rgb, labels, centers_rgb, limit=400):
    samples = rgb.reshape(-1, 3)
    step = max(1, samples.shape[0] // limit)
    indices = np.arange(0, samples.shape[0], step)[:limit]
    points = [{
        "x": round(float(samples[index, 0] / 255), 4),
        "y": round(float(samples[index, 1] / 255), 4),
        "blue": round(float(samples[index, 2] / 255), 4),
        "cluster": int(labels[index]),
    } for index in indices]
    center_points = [{
        "index": index, "x": round(float(color[0] / 255), 4), "y": round(float(color[1] / 255), 4),
        "blue": round(float(color[2] / 255), 4),
    } for index, color in enumerate(centers_rgb)]
    return {"points": points, "centers": center_points, "axes": ["R/255", "G/255"]}
