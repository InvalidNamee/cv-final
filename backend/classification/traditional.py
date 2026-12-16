import json
from functools import lru_cache
from hashlib import file_digest
from math import isfinite
from time import perf_counter

import cv2 as cv
import joblib
import numpy as np
from fastapi import HTTPException

from . import explain, registry
from .labels import chinese_labels


CLASSES = (
    ("n01440764", 0, "tench"), ("n02102040", 217, "English springer"),
    ("n02979186", 482, "cassette player"), ("n03000684", 491, "chain saw"),
    ("n03028079", 497, "church"), ("n03394916", 566, "French horn"),
    ("n03417042", 569, "garbage truck"), ("n03425413", 571, "gas pump"),
    ("n03445777", 574, "golf ball"), ("n03888257", 701, "parachute"),
)
METHODS = {
    "bow_svm": ("视觉词袋 + SVM", "将局部 SIFT 描述子汇聚为视觉词频", 64),
    "hog_svm": ("HOG + SVM", "以局部梯度的方向分布描述轮廓", 1764),
    "lbp_color_tree": ("LBP 与颜色 + 决策树", "组合纹理编码与 HSV 直方图", 304),
}
VOCAB_SIZE = 64
IMAGE_SIZE = 128
PREPARE_COMMAND = "uv run --no-sync python -m classification.prepare_traditional"
WEIGHT_ERROR = f"传统分类资产不可用，请在 backend 运行 {PREPARE_COMMAND}"
ASSET_FORMAT = "imagenette-320-v1"


def class_catalog():
    zh = chinese_labels()
    return [{"wnid": wnid, "classIndex": index, "label": label, "labelZh": zh[index]}
            for wnid, index, label in CLASSES]


def asset_dir():
    return registry.model_dir() / "traditional"


def resized(image):
    method = cv.INTER_AREA if max(image.shape[:2]) >= IMAGE_SIZE else cv.INTER_LINEAR
    return cv.resize(image, (IMAGE_SIZE, IMAGE_SIZE), interpolation=method)


def sift_features(image):
    gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    return cv.SIFT_create(nfeatures=128).detectAndCompute(gray, None)


def word_histogram(vocabulary, descriptors):
    if descriptors is None:
        return np.zeros(VOCAB_SIZE, dtype=np.float32)
    counts = np.bincount(vocabulary.predict(descriptors), minlength=VOCAB_SIZE).astype(np.float32)
    return cv.normalize(counts, None, norm_type=cv.NORM_L2).ravel()


def hog_features(image):
    hog = cv.HOGDescriptor((128, 128), (32, 32), (16, 16), (16, 16), 9)
    return hog.compute(cv.cvtColor(image, cv.COLOR_BGR2GRAY)).ravel()


def hog_preview(image, features):
    # OpenCV orders the 7x7 blocks by column. Reuse their actual orientation bins.
    strengths = features.reshape(7, 7, 4, 9).mean(axis=2).transpose(1, 0, 2)
    directions = np.deg2rad((np.arange(9) + 0.5) * 20)
    unit_vectors = np.column_stack((np.cos(directions), np.sin(directions)))
    preview = cv.resize(image, (256, 256), interpolation=cv.INTER_LINEAR)
    preview = cv.convertScaleAbs(preview, alpha=0.30)
    for row, col in np.ndindex(7, 7):
        center = np.array((32 * (col + 1), 32 * (row + 1)))
        for direction, strength in zip(unit_vectors, strengths[row, col], strict=True):
            offset = direction * strength * 42
            cv.line(preview, tuple(np.rint(center - offset).astype(int)),
                    tuple(np.rint(center + offset).astype(int)), (40, 225, 255), 1, cv.LINE_AA)
    return preview, strengths.sum(axis=(0, 1)).tolist()


def lbp_features(image):
    gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
    center = gray[1:-1, 1:-1]
    lbp = np.zeros_like(center)
    for bit, (y, x) in enumerate(((0, 0), (0, 1), (0, 2), (1, 2), (2, 2), (2, 1), (2, 0), (1, 0))):
        neighbor = gray[y:y + center.shape[0], x:x + center.shape[1]]
        lbp |= (neighbor >= center).astype(np.uint8) << bit
    hsv = cv.cvtColor(image, cv.COLOR_BGR2HSV)
    histograms = [cv.calcHist([lbp], [0], None, [256], [0, 256]).ravel()]
    histograms.extend(cv.calcHist([hsv], [channel], None, [16], [0, limit]).ravel()
                      for channel, limit in enumerate((180, 256, 256)))
    distributions = [counts / counts.sum() for counts in histograms]
    return lbp, distributions


def decision_path(tree, vector):
    data = tree.tree_
    features = np.asarray(vector).ravel()
    nodes = tree.decision_path(features[None]).indices
    path = []
    for node in nodes[:-1]:
        index = int(data.feature[node])
        threshold = float(data.threshold[node])
        value = float(features[index])
        name = f"LBP {index}" if index < 256 else f"{'HSV'[(index - 256) // 16]} 色阶 {(index - 256) % 16}"
        path.append({"node": int(node), "feature": name, "value": value, "threshold": threshold, "wentLeft": value <= threshold})
    return path


def extract(algorithm, image, vocabulary=None):
    if algorithm == "bow_svm":
        points, descriptors = sift_features(image)
        vector = word_histogram(vocabulary, descriptors)
        marked = cv.drawKeypoints(image, points, None, (40, 225, 255), flags=cv.DRAW_MATCHES_FLAGS_DRAW_RICH_KEYPOINTS)
        return vector, {"resized": image, "visualization": marked, "histograms": {"视觉词频": vector.tolist()}, "keypointCount": len(points)}
    if algorithm == "hog_svm":
        gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
        vector = hog_features(image)
        preview, orientation = hog_preview(image, vector)
        return vector, {"resized": image, "gray": gray, "visualization": preview, "histograms": {"梯度方向": orientation},
                        "summary": {"mean": float(vector.mean()), "l2Norm": float(np.linalg.norm(vector))}}
    lbp, distributions = lbp_features(image)
    return np.concatenate(distributions), {
        "resized": image,
        "visualization": cv.applyColorMap(lbp, cv.COLORMAP_TURBO),
        "histograms": {name: values.tolist() for name, values in zip(("LBP", "色相", "饱和度", "明度"), distributions, strict=True)},
    }


def asset_entry(algorithm):
    directory = asset_dir()
    try:
        data = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        if data["format"] != ASSET_FORMAT or data["classes"] != class_catalog():
            return None
        entry = data["models"][algorithm]
        if (entry["filename"] != algorithm + ".joblib" or len(bytes.fromhex(entry["sha256"])) != 32
                or not 0 <= entry["valAccuracy"] <= 1):
            return None
        return entry
    except (OSError, ValueError, TypeError, KeyError):
        return None


@lru_cache(maxsize=12)
def verified_asset(path, digest, revision):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest() == digest


@lru_cache(maxsize=6)
def load_verified_asset(path, digest, revision):
    with path.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("传统分类资产校验失败")
        stream.seek(0)
        return joblib.load(stream)


def load_asset(algorithm):
    entry = asset_entry(algorithm)
    if entry is None:
        raise HTTPException(503, WEIGHT_ERROR)
    path = asset_dir() / entry["filename"]
    try:
        return load_verified_asset(path, entry["sha256"], registry.weight_revision(path))
    except (OSError, ValueError, EOFError, ImportError) as error:
        raise HTTPException(503, WEIGHT_ERROR) from error


def traditional_model_status():
    status = []
    classes = class_catalog()
    for key, (name, description, dimensions) in METHODS.items():
        path = asset_dir() / (key + ".joblib")
        entry = asset_entry(key)
        try:
            ready = bool(entry and verified_asset(path, entry["sha256"], registry.weight_revision(path)))
        except OSError:
            ready = False
        status.append({
            "id": key, "name": name, "description": description, "family": "handcrafted",
            "paradigm": "traditional", "group": "traditional", "labelSpace": "imagenette-10", "classes": classes,
            "weights": ASSET_FORMAT, "inputSize": IMAGE_SIZE, "parameterCount": None,
            "featureCount": dimensions, "weightFilename": path.name, "weightPath": str(path),
            "weightSha256": entry["sha256"] if entry else None, "weightReady": ready,
            "valAccuracy": entry["valAccuracy"] if entry and ready else None, "availableDevices": ["cpu"],
            "stages": [], "defaultParams": {"topK": 5}, "supportedParams": {"topK": {"type": "integer", "min": 1, "max": 10}},
        })
    return status


def elapsed(start):
    return (perf_counter() - start) * 1000


def classify(algorithm, image, params, started, decode_ms):
    init = perf_counter()
    assets = load_asset(algorithm)
    classifier = assets["classifier"]
    preview = resized(image)
    vector, artifacts = extract(algorithm, preview, assets.get("vocabulary"))
    preprocess_ms = elapsed(init)

    inference_start = perf_counter()
    vector = vector[None]
    if algorithm == "bow_svm":
        raw = classifier.decision_function(vector)[0]
        probabilities = np.exp(raw - raw.max())
        probabilities /= probabilities.sum()
    elif algorithm == "hog_svm":
        calibrated = getattr(classifier, "calibrated_classifiers_", None)
        estimator = calibrated[0].estimator if calibrated else classifier
        raw = estimator.decision_function(vector)[0]
        probabilities = classifier.predict_proba(vector)[0]
    else:
        probabilities = classifier.predict_proba(vector)[0]
        raw = probabilities
    catalog = {entry["classIndex"]: entry for entry in class_catalog()}
    entries = []
    for index, score, logit in zip(classifier.classes_, probabilities, raw, strict=True):
        label = catalog[int(index)]
        if not (isfinite(score) and isfinite(logit)):
            raise RuntimeError("传统分类器返回非有限分数")
        entries.append({key: label[key] for key in ("classIndex", "label", "labelZh")} |
                       {"score": float(score), "logit": float(logit)})
    predictions = sorted(entries, key=lambda entry: -entry["score"])[:params["topK"]]
    inference_ms = elapsed(inference_start)

    explain_start = perf_counter()
    artifacts["resizedImageBase64"] = explain.png_base64(artifacts.pop("resized"))
    if "gray" in artifacts:
        artifacts["grayImageBase64"] = explain.png_base64(artifacts.pop("gray"))
    artifacts["imageBase64"] = explain.png_base64(artifacts.pop("visualization"))
    artifacts["decisionScores"] = [{"classIndex": entry["classIndex"], "label": entry["label"], "labelZh": entry["labelZh"],
                                    "value": entry["logit"]} for entry in entries]
    artifacts["decisionPath"] = decision_path(classifier, vector) if algorithm == "lbp_color_tree" else None
    height, width = image.shape[:2]
    return {
        "algorithm": algorithm, "name": METHODS[algorithm][0], "family": "handcrafted", "weights": ASSET_FORMAT,
        "paradigm": "traditional", "group": "traditional", "labelSpace": "imagenette-10",
        "backend": "cpu", "params": params, "input": {"width": width, "height": height},
        "preprocessing": None, "predictions": predictions, "featureMaps": None, "gradCam": None,
        "traditionalArtifacts": artifacts,
        "timingMs": {"decodeMs": decode_ms, "preprocessMs": preprocess_ms, "inferenceMs": inference_ms,
                     "explainMs": elapsed(explain_start), "totalMs": elapsed(started)},
    }
