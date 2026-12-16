"""传统目标检测：多尺度滑窗 HOG+SVM 与选择性搜索候选区域。"""

from time import perf_counter

import cv2
import numpy as np

from . import explain, registry

HOG_WINDOW = (64, 128)
HOG_PADDING = (8, 8)
MAX_WORK_SIDE = 1600
MAX_LEVELS = 40
MAX_DENSE_WINDOWS = 240
SELECTIVE_WORK_SIDE = 900
SELECTIVE_PRESETS = {
    "fast": {
        "label": "fast",
        "sigma": 0.8,
        "kValues": (150, 300, 450),
        "imageSpaces": ("HSV", "Lab"),
        "strategies": ("颜色", "填充", "纹理", "尺寸"),
    },
    "quality": {
        "label": "quality",
        "sigma": 0.8,
        "kValues": (150, 300, 450, 600, 750),
        "imageSpaces": ("HSV", "Lab", "灰度", "H 通道", "RGB-I"),
        "strategies": ("颜色", "填充", "纹理", "尺寸", "填充（单独）", "尺寸（单独）"),
    },
}
INITIAL_SEGMENTATION = {"k": 150, "minSize": 100}


def elapsed_ms(started):
    return (perf_counter() - started) * 1000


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
        "detections": [],
        "detectionCount": 0,
        "candidates": None,
        "empty": True,
        "message": None,
        "artifacts": {},
        "timingMs": {"decodeMs": decode_ms, "preprocessMs": 0.0, "inferenceMs": 0.0,
                     "postprocessMs": 0.0, "totalMs": elapsed_ms(started)},
    }


def _hog_crop(image, x, y):
    width, height = HOG_WINDOW
    if x >= 0 and y >= 0 and x + width <= image.shape[1] and y + height <= image.shape[0]:
        return image[y:y + height, x:x + width].copy()
    px, py = HOG_PADDING
    padded = cv2.copyMakeBorder(image, py, py, px, px, cv2.BORDER_REFLECT_101)
    return padded[y + py:y + py + height, x + px:x + px + width].copy()


def sliding_window_hog(image, params, started, decode_ms):
    definition = registry.METHODS["sliding_window_hog"]
    result = base_result(definition, params, image, started, decode_ms)
    height, width = image.shape[:2]
    source_hog = cv2.HOGDescriptor()
    source_hog.setSVMDetector(cv2.HOGDescriptor_getDefaultPeopleDetector())
    threshold = params["scoreThreshold"]
    stride = int(params["winStride"])
    step = params["scale"]

    if width < HOG_WINDOW[0] or height < HOG_WINDOW[1]:
        result["message"] = (f"图像尺寸 {width}×{height} 小于 HOG 行人窗口 64×128，"
                             "滑窗无法覆盖完整窗口，请换用更大的图像。")
        result["artifacts"]["overlay"] = explain.draw_detections(image, [])
        result["artifacts"]["pyramid"] = {"levels": [], "workScale": 1.0,
                                          "windowSize": list(HOG_WINDOW)}
        result["timingMs"]["totalMs"] = elapsed_ms(started)
        return result

    preprocess_started = perf_counter()
    work_scale = min(1.0, MAX_WORK_SIDE / max(height, width))
    work = image if work_scale >= 1.0 else cv2.resize(
        image, (round(width * work_scale), round(height * work_scale)), interpolation=cv2.INTER_AREA)
    work_height, work_width = work.shape[:2]
    preprocess_ms = elapsed_ms(preprocess_started)

    levels = []
    raw_scores = []
    candidates = []
    dense = []
    best = None
    inference_started = perf_counter()
    scale = 1.0
    while len(levels) < MAX_LEVELS:
        level_width = round(work_width / scale)
        level_height = round(work_height / scale)
        if level_width < HOG_WINDOW[0] or level_height < HOG_WINDOW[1]:
            break
        level_image = work if scale == 1.0 else cv2.resize(
            work, (level_width, level_height), interpolation=cv2.INTER_AREA)
        # 收集全部窗口的 SVM 分数；阈值过滤在下方按 scoreThreshold 单独执行。
        rects, weights = source_hog.detect(
            level_image, hitThreshold=-1e6, winStride=(stride, stride), padding=HOG_PADDING)
        locations = np.asarray(rects).reshape(-1, 2)
        weights = np.asarray(weights).ravel()
        factor = scale / work_scale
        level_candidates = 0
        for (x, y), score in zip(locations, weights, strict=True):
            value = float(score)
            raw_scores.append(value)
            box = (float(x) * factor, float(y) * factor,
                   HOG_WINDOW[0] * factor, HOG_WINDOW[1] * factor)
            item = {"x": box[0], "y": box[1], "width": box[2], "height": box[3], "score": value}
            if len(dense) < MAX_DENSE_WINDOWS:
                dense.append((box, value))
            if value >= threshold:
                candidates.append(item)
                level_candidates += 1
            if best is None or value > best["score"]:
                best = {**item, "crop": _hog_crop(level_image, int(x), int(y))}
        levels.append({
            "scale": round(scale, 4),
            "width": level_width,
            "height": level_height,
            "windows": int(len(locations)),
            "candidates": level_candidates,
        })
        scale *= step

    representative = None
    if best is not None:
        descriptor = source_hog.compute(best["crop"]).ravel()
        orientation = descriptor.reshape(-1, 4, 9).sum(axis=(0, 1))
        total = float(orientation.sum()) or 1.0
        histogram = [float(value / total) for value in orientation]
        left, top = max(0., best["x"]), max(0., best["y"])
        right = min(width, best["x"] + best["width"])
        bottom = min(height, best["y"] + best["height"])
        representative = {
            "box": [left, top, right - left, bottom - top],
            "score": best["score"],
            "descriptorLength": int(descriptor.size),
            "blockCount": int(descriptor.size // 36),
            "mean": float(descriptor.mean()),
            "l2Norm": float(np.linalg.norm(descriptor)),
            "histogram": histogram,
            "binLabels": [f"{index * 20}°–{index * 20 + 20}°" for index in range(9)],
            "windowImageBase64": explain.png_base64(_hog_window_preview(best["crop"], best["score"])),
        }
    inference_ms = elapsed_ms(inference_started)

    postprocess_started = perf_counter()
    boxes_wh = [[item["x"], item["y"], item["width"], item["height"]] for item in candidates]
    scores = [item["score"] for item in candidates]
    kept = cv2.dnn.NMSBoxes(boxes_wh, scores, threshold, params["nmsThreshold"]) if candidates else []
    kept = np.asarray(kept).ravel().tolist()
    detections = []
    for index in kept:
        item = candidates[int(index)]
        x1 = max(0.0, item["x"])
        y1 = max(0.0, item["y"])
        x2 = min(float(width), item["x"] + item["width"])
        y2 = min(float(height), item["y"] + item["height"])
        if x2 <= x1 or y2 <= y1:
            continue
        detections.append({
            "box": [x1, y1, x2, y2], "classIndex": 0, "label": "person",
            "labelZh": "行人", "score": round(item["score"], 4),
        })
    detections.sort(key=lambda entry: entry["score"], reverse=True)

    before = explain.draw_candidates(
        image, [[item["x"], item["y"], item["width"], item["height"]] for item in candidates], limit=120)
    after = explain.draw_detections(image, detections)
    result["detections"] = detections
    result["detectionCount"] = len(detections)
    result["empty"] = not detections
    if result["empty"]:
        result["message"] = "未保留行人框：可降低分数阈值、缩小窗口步幅，或换用包含完整行人的图像。"
    result["artifacts"] = {
        "pyramid": {
            "levels": levels,
            "workScale": work_scale,
            "workWidth": work_width,
            "workHeight": work_height,
            "windowSize": list(HOG_WINDOW),
            "scaleStep": step,
            "maxLevels": MAX_LEVELS,
            "imageBase64": explain.png_base64(explain.resize_to_max(work, 480)[0]),
        },
        "windows": {
            "total": len(raw_scores),
            "candidates": len(candidates),
            "winStride": stride,
            "windowSize": list(HOG_WINDOW),
            "blockStride": 8,
            "imageBase64": explain.draw_candidates(
                image, [[box[0], box[1], box[2], box[3]] for box, _score in dense])["imageBase64"]
            if dense else None,
            "shownWindows": min(len(dense), MAX_DENSE_WINDOWS),
        },
        "hog": representative or {"skipped": True, "reason": "未找到可计算的滑窗"},
        "scores": {
            "threshold": threshold,
            "candidateCount": len(candidates),
            "positiveCount": int(sum(1 for value in raw_scores if value >= 0)),
            "histogram": explain.histogram(raw_scores, 24),
            "topScores": [round(float(value), 4) for value in sorted(raw_scores, reverse=True)[:12]],
        },
        "nms": {
            "before": len(candidates),
            "after": len(detections),
            "iouThreshold": params["nmsThreshold"],
            "beforeImageBase64": before["imageBase64"],
            "afterImageBase64": after["imageBase64"],
        },
        "overlay": after,
    }
    result["timingMs"]["preprocessMs"] = preprocess_ms
    result["timingMs"]["inferenceMs"] = inference_ms
    result["timingMs"]["postprocessMs"] = elapsed_ms(postprocess_started)
    result["timingMs"]["totalMs"] = elapsed_ms(started)
    return result


def _hog_window_preview(crop, score):
    preview = cv2.resize(crop, (HOG_WINDOW[0] * 2, HOG_WINDOW[1] * 2), interpolation=cv2.INTER_NEAREST)
    height, width = preview.shape[:2]
    for x in range(0, width, 16):
        cv2.line(preview, (x, 0), (x, height), (120, 120, 120), 1)
    for y in range(0, height, 16):
        cv2.line(preview, (0, y), (width, y), (120, 120, 120), 1)
    for x in range(0, width, 32):
        cv2.line(preview, (x, 0), (x, height), (255, 255, 255), 1)
    for y in range(0, height, 32):
        cv2.line(preview, (0, y), (width, y), (255, 255, 255), 1)
    cv2.putText(preview, f"score {score:.2f}", (4, height - 6),
                cv2.FONT_HERSHEY_SIMPLEX, 0.5, (20, 20, 20), 2, cv2.LINE_AA)
    cv2.putText(preview, f"score {score:.2f}", (4, height - 6),
                cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return preview


def selective_search(image, params, started, decode_ms):
    definition = registry.METHODS["selective_search"]
    result = base_result(definition, params, image, started, decode_ms)
    strategy = params["strategy"]
    preset = SELECTIVE_PRESETS[strategy]
    height, width = image.shape[:2]

    work_scale = min(1.0, SELECTIVE_WORK_SIDE / max(height, width))
    work = image if work_scale >= 1.0 else cv2.resize(
        image, (round(width * work_scale), round(height * work_scale)), interpolation=cv2.INTER_AREA)
    segmentation = cv2.ximgproc.segmentation
    preprocess_started = perf_counter()
    hsv = cv2.cvtColor(work, cv2.COLOR_BGR2HSV)
    graph = segmentation.createGraphSegmentation(
        sigma=preset["sigma"], k=INITIAL_SEGMENTATION["k"], min_size=INITIAL_SEGMENTATION["minSize"])
    labels = graph.processImage(hsv)
    region_count = int(labels.max()) + 1
    preprocess_ms = elapsed_ms(preprocess_started)

    inference_started = perf_counter()
    search = segmentation.createSelectiveSearchSegmentation()
    search.setBaseImage(work)
    if strategy == "fast":
        search.switchToSelectiveSearchFast()
    else:
        search.switchToSelectiveSearchQuality()
    rects = search.process()
    inference_ms = elapsed_ms(inference_started)

    postprocess_started = perf_counter()
    inverse = 1.0 / work_scale
    boxes = []
    for x, y, box_width, box_height in rects:
        boxes.append([
            float(x) * inverse, float(y) * inverse,
            float(box_width) * inverse, float(box_height) * inverse,
        ])
    shown = min(int(params["maxCandidates"]), len(boxes))
    visible = boxes[:shown]

    segmentation_preview = _segmentation_preview(work, labels, region_count)
    candidates_preview = explain.draw_candidates(image, visible, limit=200)
    result["candidates"] = {"total": len(boxes), "shown": shown, "boxes": visible}
    result["empty"] = not boxes
    result["message"] = None if boxes else "当前预设未生成候选区域，请尝试切换质量预设或更换图像。"
    result["artifacts"] = {
        "segmentation": {
            "imageBase64": segmentation_preview,
            "regionCount": region_count,
            "strategy": strategy,
            "preset": {
                "sigma": preset["sigma"],
                "kValues": list(preset["kValues"]),
                "imageSpaces": list(preset["imageSpaces"]),
                "strategies": list(preset["strategies"]),
            },
            "initial": {"k": INITIAL_SEGMENTATION["k"], "minSize": INITIAL_SEGMENTATION["minSize"]},
            "workScale": work_scale,
        },
        "merge": {
            "candidateTotal": len(boxes),
            "strategy": strategy,
            "strategies": list(preset["strategies"]),
            "kValues": list(preset["kValues"]),
            "imageSpaces": list(preset["imageSpaces"]),
        },
        "candidates": {
            "imageBase64": candidates_preview["imageBase64"],
            "total": len(boxes),
            "shown": shown,
            "maxCandidates": int(params["maxCandidates"]),
            "boxes": visible,
            "previewWidth": candidates_preview["previewWidth"],
            "previewHeight": candidates_preview["previewHeight"],
        },
        "overlay": {
            "imageBase64": candidates_preview["imageBase64"],
            "width": width,
            "height": height,
            "boxes": visible,
            "total": len(boxes),
            "shown": shown,
        },
    }
    result["timingMs"]["preprocessMs"] = preprocess_ms
    result["timingMs"]["inferenceMs"] = inference_ms
    result["timingMs"]["postprocessMs"] = elapsed_ms(postprocess_started)
    result["timingMs"]["totalMs"] = elapsed_ms(started)
    return result


def _segmentation_preview(work, labels, region_count):
    rng = np.random.default_rng(2024)
    palette = rng.integers(40, 255, size=(max(region_count, 1), 3), dtype=np.uint8)
    colorized = palette[labels]
    boundaries = np.zeros(labels.shape, dtype=bool)
    boundaries[:-1, :] |= labels[:-1, :] != labels[1:, :]
    boundaries[:, :-1] |= labels[:, :-1] != labels[:, 1:]
    colorized[boundaries] = (255, 255, 255)
    preview, _ = explain.resize_to_max(colorized, 720)
    return explain.png_base64(preview)
