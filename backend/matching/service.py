import base64
from time import perf_counter

import cv2 as cv
import numpy as np
from fastapi import HTTPException

from processing import MAX_IMAGE_SIDE, decode_image, parse_pair_upload, parse_single_image_upload


DEFAULT_PARAMS = {"detector": "sift", "ratioThreshold": 0.75, "ransacThreshold": 4.0, "maxMatches": 60}
DEFAULT_SIFT_PARAMS = {"nfeatures": 200, "nOctaveLayers": 3, "contrastThreshold": 0.04, "edgeThreshold": 10.0, "sigma": 1.6}
NO_GEOMETRY = "有效匹配点不足或单应性退化，请选用视野重叠的图像或调整筛选阈值"
LARGE_CANVAS = "透视投影超出最大画布限制（4096 像素）"


def sift_params(params):
    if not isinstance(params, dict) or params.keys() - DEFAULT_SIFT_PARAMS.keys():
        raise HTTPException(400, "params 必须为受支持的 SIFT 参数对象")
    params = DEFAULT_SIFT_PARAMS | params
    ranges = (
        ("nfeatures", (int,), 50, 1000),
        ("nOctaveLayers", (int,), 2, 5),
        ("contrastThreshold", (int, float), 0.01, 0.12),
        ("edgeThreshold", (int, float), 3.0, 20.0),
        ("sigma", (int, float), 0.8, 2.4),
    )
    for key, accepted, low, high in ranges:
        value = params[key]
        if type(value) not in accepted or not low <= value <= high:
            raise HTTPException(400, f"{key} 须为 {low} 到 {high} 范围内的有效数值")
    return {
        "nfeatures": int(params["nfeatures"]),
        "nOctaveLayers": int(params["nOctaveLayers"]),
        "contrastThreshold": float(params["contrastThreshold"]),
        "edgeThreshold": float(params["edgeThreshold"]),
        "sigma": float(params["sigma"]),
    }


def matching_params(params, stitch):
    defaults = DEFAULT_PARAMS | ({"blendMode": "feather"} if stitch else {})
    if not isinstance(params, dict) or params.keys() - defaults.keys():
        raise HTTPException(400, "params 必须为受支持的参数对象")
    params = defaults | params
    if params["detector"] not in ("sift", "orb"):
        raise HTTPException(400, "detector 须为 sift 或 orb")
    if stitch and params["blendMode"] not in ("feather", "average"):
        raise HTTPException(400, "blendMode 须为 feather 或 average")
    for key, low, high in (("ratioThreshold", 0.5, 0.95), ("ransacThreshold", 1.0, 10.0), ("maxMatches", 10, 200)):
        value = params[key]
        accepted = (int,) if key == "maxMatches" else (int, float)
        if type(value) not in accepted or not low <= value <= high:
            raise HTTPException(400, f"{key} 须为 {low} 到 {high} 范围内的有效数值")
    return params


def png_base64(image, max_side=1200):
    if max(image.shape[:2]) > max_side:
        height, width = image.shape[:2]
        scale = max_side / max(height, width)
        image = cv.resize(image, (max(1, round(width * scale)), max(1, round(height * scale))), interpolation=cv.INTER_AREA)
    ok, encoded = cv.imencode(".png", image)
    if not ok:
        raise RuntimeError("无法编码匹配图像")
    return base64.b64encode(encoded).decode("ascii")


def elapsed(start):
    return (perf_counter() - start) * 1000


def corners(image):
    height, width = image.shape[:2]
    return np.float64([[0, 0], [width, 0], [width, height], [0, height]])


def projection_canvas(image_a, image_b, homography):
    b_corners = corners(image_b)
    scale = b_corners @ homography[2, :2] + homography[2, 2]
    if scale.min() <= 0 <= scale.max():
        raise HTTPException(422, LARGE_CANVAS)
    projected = cv.perspectiveTransform(b_corners[None], homography)[0]
    if not np.isfinite(projected).all():
        raise HTTPException(422, LARGE_CANVAS)
    points = np.concatenate((corners(image_a), projected))
    origin = np.floor(points.min(axis=0))
    extent = np.ceil(points.max(axis=0)) - origin
    if not np.isfinite(extent).all() or extent.max() > MAX_IMAGE_SIDE:
        raise HTTPException(422, LARGE_CANVAS)
    tx, ty = -origin
    translation = np.float64([[1, 0, tx], [0, 1, ty], [0, 0, 1]])
    return translation, (int(extent[0]), int(extent[1]))


def warp_and_blend(image_a, image_b, homography, blend_mode):
    translation, size = projection_canvas(image_a, image_b, homography)
    projected_b = translation @ homography
    a = cv.warpPerspective(image_a, translation, size)
    b = cv.warpPerspective(image_b, projected_b, size)
    masks = [
        cv.warpPerspective(np.ones(image.shape[:2], dtype=np.uint8), matrix, size, flags=cv.INTER_NEAREST)
        for image, matrix in [(image_a, translation), (image_b, projected_b)]
    ]
    if blend_mode == "feather":
        weights = [cv.distanceTransform(cv.copyMakeBorder(mask, 1, 1, 1, 1, cv.BORDER_CONSTANT),
                  cv.DIST_L2, cv.DIST_MASK_3)[1:-1, 1:-1] for mask in masks]
    else:
        weights = [mask.astype(np.float32) for mask in masks]
    return b, cv.blendLinear(a, b, *weights), size


def process_pair(image_a, image_b, params, stitch=False):
    started = perf_counter()
    detector, norm = ((cv.SIFT_create(nfeatures=2500), cv.NORM_L2) if params["detector"] == "sift"
                      else (cv.ORB_create(nfeatures=2500), cv.NORM_HAMMING))
    points_a, desc_a = detector.detectAndCompute(cv.cvtColor(image_a, cv.COLOR_BGR2GRAY), None)
    points_b, desc_b = detector.detectAndCompute(cv.cvtColor(image_b, cv.COLOR_BGR2GRAY), None)
    detect_ms = elapsed(started)
    if desc_a is None or desc_b is None or len(desc_b) < 2:
        raise HTTPException(422, NO_GEOMETRY)

    matching_started = perf_counter()
    pairs = cv.BFMatcher(norm).knnMatch(desc_a, desc_b, k=2)
    raw = sorted((pair[0] for pair in pairs if pair), key=lambda m: m.distance)
    good = sorted((m for pair in pairs if len(pair) == 2 for m, n in [pair]
                   if m.distance < params["ratioThreshold"] * n.distance), key=lambda m: m.distance)
    if len(good) < 4:
        raise HTTPException(422, NO_GEOMETRY)
    match_ms = elapsed(matching_started)

    ransac_started = perf_counter()
    source = np.float32([points_b[match.trainIdx].pt for match in good])
    target = np.float32([points_a[match.queryIdx].pt for match in good])
    homography, mask = cv.findHomography(source, target, cv.RANSAC, params["ransacThreshold"])
    if homography is None or mask is None or not np.isfinite(homography).all() or np.linalg.matrix_rank(homography) < 3:
        raise HTTPException(422, NO_GEOMETRY)
    inliers = [m for m, kept in zip(good, mask.ravel(), strict=True) if kept]
    outliers = [m for m, kept in zip(good, mask.ravel(), strict=True) if not kept]
    if len(inliers) < 4:
        raise HTTPException(422, NO_GEOMETRY)
    timing = {"detectMs": detect_ms, "matchMs": match_ms, "ransacMs": elapsed(ransac_started)}

    if stitch:
        warp_started = perf_counter()
        warped, blended, size = warp_and_blend(image_a, image_b, homography, params["blendMode"])
        timing["stitchMs"] = elapsed(warp_started)

    render_started = perf_counter()
    maximum = params["maxMatches"]
    draw_args = (image_a, points_a, image_b, points_b)
    flags = cv.DrawMatchesFlags_NOT_DRAW_SINGLE_POINTS
    raw_image = cv.drawMatches(*draw_args, raw[:maximum], None, matchColor=(0, 170, 255), flags=flags)
    rejected = outliers[:maximum // 4]
    accepted = inliers[:maximum - len(rejected)]
    geometry_image = cv.drawMatches(*draw_args, rejected, None, matchColor=(165, 165, 165), flags=flags)
    cv.drawMatches(*draw_args, accepted, geometry_image, matchColor=(65, 200, 65),
                   flags=flags | cv.DrawMatchesFlags_DRAW_OVER_OUTIMG)
    result = {
        "params": params, "backend": "cpu", "timingMs": timing,
        "keypointsA": {"count": len(points_a), "imageBase64": png_base64(cv.drawKeypoints(image_a, points_a, None, (80, 215, 255)))},
        "keypointsB": {"count": len(points_b), "imageBase64": png_base64(cv.drawKeypoints(image_b, points_b, None, (80, 215, 255)))},
        "rawMatchCount": len(raw), "goodMatchCount": len(good), "inlierCount": len(inliers),
        "inlierRatio": len(inliers) / len(good), "homography": homography.tolist(),
        "rawMatchesImageBase64": png_base64(raw_image), "inliersImageBase64": png_base64(geometry_image),
    }
    if stitch:
        result.update(warpedBImageBase64=png_base64(warped, MAX_IMAGE_SIDE), stitchedImageBase64=png_base64(blended, MAX_IMAGE_SIDE),
                      stitchedSize={"width": size[0], "height": size[1]})
    timing["renderMs"] = elapsed(render_started)
    timing["totalMs"] = elapsed(started)
    return result


def run_upload(content_type, body, stitch):
    started = perf_counter()
    data_a, data_b, requested = parse_pair_upload(content_type, body)
    params = matching_params(requested, stitch)
    image_a, image_b = decode_image(data_a), decode_image(data_b)
    decode_ms = elapsed(started)
    try:
        result = process_pair(image_a, image_b, params, stitch)
    except (cv.error, RuntimeError, np.linalg.LinAlgError) as error:
        raise HTTPException(500, "双图处理失败，请检查输入后重试") from error
    result["timingMs"].update(decodeMs=decode_ms, totalMs=elapsed(started))
    return result


def _tile_images(tiles, pad=4):
    resized = [cv.resize(tile, (240, max(90, round(240 * tile.shape[0] / max(1, tile.shape[1])))), interpolation=cv.INTER_AREA) for tile in tiles]
    height = max(item.shape[0] for item in resized)
    width = sum(item.shape[1] for item in resized) + pad * max(0, len(resized) - 1)
    canvas = np.full((height, width, 3), 248, dtype=np.uint8)
    offset = 0
    for item in resized:
        bgr = cv.cvtColor(item, cv.COLOR_GRAY2BGR) if item.ndim == 2 else item
        canvas[:item.shape[0], offset:offset + item.shape[1]] = bgr
        offset += item.shape[1] + pad
    return canvas


def process_sift(image, params):
    started = perf_counter()
    gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    layers = params["nOctaveLayers"]
    sigma = params["sigma"]
    scale_count = layers + 3
    blurred = [cv.GaussianBlur(gray, (0, 0), sigmaX=sigma * (2 ** (i / layers))) for i in range(scale_count)]
    dogs = []
    for i in range(scale_count - 1):
        diff = np.abs(blurred[i + 1].astype(np.float32) - blurred[i].astype(np.float32))
        span = float(diff.max())
        norm = np.zeros_like(diff, dtype=np.uint8) if span <= 1e-6 else np.clip(diff / span * 255.0, 0, 255).astype(np.uint8)
        dogs.append(cv.applyColorMap(norm, cv.COLORMAP_INFERNO))
    scale_ms = elapsed(started)

    detect_started = perf_counter()
    detector = cv.SIFT_create(
        nfeatures=params["nfeatures"],
        nOctaveLayers=layers,
        contrastThreshold=params["contrastThreshold"],
        edgeThreshold=params["edgeThreshold"],
        sigma=sigma,
    )
    keypoints, descriptors = detector.detectAndCompute(gray, None)
    detect_ms = elapsed(detect_started)

    render_started = perf_counter()
    ordered = sorted(keypoints or (), key=lambda kp: kp.response, reverse=True)
    rich_image = cv.drawKeypoints(image, ordered, None, (40, 225, 255), flags=cv.DRAW_MATCHES_FLAGS_DRAW_RICH_KEYPOINTS)

    if descriptors is not None and len(descriptors) > 0:
        desc_array = descriptors.astype(np.float32)
        order_idx = np.argsort([kp.response for kp in keypoints])[::-1][:32]
        sample_desc = desc_array[order_idx]
        max_val = max(float(sample_desc.max()), 1.0)
        gray_heat = np.clip(sample_desc / max_val * 255.0, 0, 255).astype(np.uint8)
        colored_heat = cv.applyColorMap(cv.resize(gray_heat, (512, max(96, len(sample_desc) * 8)), interpolation=cv.INTER_NEAREST), cv.COLORMAP_TURBO)
        desc_preview = {
            "mean": float(desc_array.mean()),
            "std": float(desc_array.std()),
            "l2NormMean": float(np.linalg.norm(desc_array, axis=1).mean()),
            "heatmapImageBase64": png_base64(colored_heat),
            "rows": np.round(sample_desc[:8, :16], 1).tolist(),
        }
        descriptor_shape = [int(desc_array.shape[0]), int(desc_array.shape[1])]
    else:
        blank = np.full((96, 512, 3), 240, dtype=np.uint8)
        desc_preview = {
            "mean": 0.0,
            "std": 0.0,
            "l2NormMean": 0.0,
            "heatmapImageBase64": png_base64(blank),
            "rows": [],
        }
        descriptor_shape = [0, 128]

    gaussian_tile = _tile_images(blurred[: min(4, len(blurred))])
    dog_tile = _tile_images(dogs[: min(4, len(dogs))])
    render_ms = elapsed(render_started)
    return {
        "params": params,
        "backend": "cpu",
        "timingMs": {
            "scaleSpaceMs": scale_ms,
            "detectMs": detect_ms,
            "renderMs": render_ms,
            "totalMs": elapsed(started),
        },
        "grayImageBase64": png_base64(gray),
        "gaussianPyramidImageBase64": png_base64(gaussian_tile, MAX_IMAGE_SIDE),
        "dogPyramidImageBase64": png_base64(dog_tile, MAX_IMAGE_SIDE),
        "keypointsRichImageBase64": png_base64(rich_image),
        "keypointCount": len(ordered),
        "keypoints": [
            {
                "x": round(float(kp.pt[0]), 2),
                "y": round(float(kp.pt[1]), 2),
                "size": round(float(kp.size), 2),
                "angle": round(float(kp.angle), 2),
                "response": round(float(kp.response), 5),
                "octave": int(kp.octave & 0xFF),
            }
            for kp in ordered[:20]
        ],
        "descriptorShape": descriptor_shape,
        "descriptorsPreview": desc_preview,
    }


def run_sift_upload(content_type, body):
    started = perf_counter()
    data, requested = parse_single_image_upload(content_type, body)
    params = sift_params(requested)
    image = decode_image(data)
    decode_ms = elapsed(started)
    try:
        result = process_sift(image, params)
    except (cv.error, RuntimeError, ValueError) as error:
        raise HTTPException(500, "SIFT 特征提取失败，请检查输入后重试") from error
    result["timingMs"].update(decodeMs=decode_ms, totalMs=elapsed(started))
    return result
