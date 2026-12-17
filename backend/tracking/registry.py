"""实时人脸检测与多目标追踪模型清单、离线权重校验与参数定义。"""

import logging
import os
from dataclasses import dataclass
from functools import lru_cache
from hashlib import file_digest
from pathlib import Path
from threading import Lock

import cv2
from fastapi import HTTPException

logger = logging.getLogger(__name__)

DEFAULT_MODEL_DIR = Path(__file__).resolve().parents[1] / "models"
YUNET_WEIGHT_ERROR = (
    "YuNet 人脸检测权重未就绪，请在 backend 运行 "
    "uv run --no-sync python -m tracking.prepare_models（也可先切换至内置 Haar 级联运行）"
)


@dataclass(frozen=True)
class DetectorDefinition:
    id: str
    name: str
    paradigm: str
    description: str
    supports_landmarks: bool
    weight_filename: str | None = None
    weight_sha256: str | None = None
    weight_url: str | None = None
    builtin_cascade: str | None = None


DETECTORS: dict[str, DetectorDefinition] = {
    "yunet": DetectorDefinition(
        id="yunet",
        name="YuNet (FaceDetectorYN)",
        paradigm="deep",
        description="轻量级单阶段 Anchor-Free 人脸检测网络（约 230 KB），同时输出边界框、置信度与 5 个面部关键点。",
        supports_landmarks=True,
        weight_filename="face_detection_yunet_2023mar.onnx",
        weight_sha256="8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
        weight_url="https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    ),
    "haar": DetectorDefinition(
        id="haar",
        name="Viola-Jones Haar 级联",
        paradigm="traditional",
        description="基于积分图 Haar-like 特征与 AdaBoost 级联分类器的经典人脸检测方法（内置 XML，无额外权重）。",
        supports_landmarks=False,
        builtin_cascade="haarcascade_frontalface_default.xml",
    ),
}

TRACKERS = {
    "bytetrack": {
        "id": "bytetrack",
        "name": "ByteTrack（高低分双阶段关联）",
        "description": "使用 Kalman 匀速运动预测与双阶段 IoU 匈牙利匹配，利用低分框稳住短时遮挡/模糊目标的 Track ID。",
    },
    "sort": {
        "id": "sort",
        "name": "SORT（单阶段关联）",
        "description": "使用 Kalman 运动预测与高分框单阶段 IoU 匈牙利匹配，适合对比双阶段关联的 ID 稳定性差异。",
    },
}

DEFAULT_PARAMS = {
    "detector": "yunet",
    "tracker": "bytetrack",
    "scoreThreshold": 0.6,
    "lowScoreThreshold": 0.2,
    "iouThreshold": 0.3,
    "maxAge": 20,
    "detectInterval": 1,
}

SUPPORTED_PARAMS = {
    "detector": {"type": "select", "options": list(DETECTORS)},
    "tracker": {"type": "select", "options": list(TRACKERS)},
    "scoreThreshold": {"type": "number", "min": 0.3, "max": 0.9, "step": 0.05},
    "lowScoreThreshold": {"type": "number", "min": 0.1, "max": 0.5, "step": 0.05},
    "iouThreshold": {"type": "number", "min": 0.1, "max": 0.7, "step": 0.05},
    "maxAge": {"type": "integer", "min": 5, "max": 60, "step": 1},
    "detectInterval": {"type": "integer", "min": 1, "max": 5, "step": 1},
}


def model_dir() -> Path:
    path = os.getenv("CV_MODEL_DIR")
    return Path(path).expanduser().resolve() if path else DEFAULT_MODEL_DIR


def weight_path(definition: DetectorDefinition, directory: Path | None = None) -> Path | None:
    if definition.weight_filename:
        return (directory or model_dir()) / definition.weight_filename
    if definition.builtin_cascade:
        return Path(cv2.data.haarcascades) / definition.builtin_cascade
    return None


def verify_weight(stream, sha256: str):
    if file_digest(stream, "sha256").hexdigest() != sha256:
        raise ValueError("权重 SHA-256 不匹配")


def _weight_revision(path: Path):
    stat = path.stat()
    return stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


@lru_cache(maxsize=8)
def _verified_path(path: Path, sha256: str, revision):
    with path.open("rb") as stream:
        verify_weight(stream, sha256)


def weight_ready(definition: DetectorDefinition, directory: Path | None = None) -> bool:
    path = weight_path(definition, directory)
    if path is None:
        return False
    if definition.weight_sha256 is None:
        return path.is_file()
    try:
        _verified_path(path, definition.weight_sha256, _weight_revision(path))
    except (OSError, ValueError):
        return False
    return True


def require_weight_path(definition: DetectorDefinition, directory: Path | None = None) -> Path:
    if not weight_ready(definition, directory):
        if definition.id == "yunet":
            raise HTTPException(503, YUNET_WEIGHT_ERROR)
        raise HTTPException(503, f"检测器 {definition.name} 不可用")
    path = weight_path(definition, directory)
    assert path is not None
    return path


def catalog_payload() -> dict:
    directory = model_dir()
    detectors = []
    for definition in DETECTORS.values():
        resolved = weight_path(definition, directory)
        detectors.append({
            "id": definition.id,
            "name": definition.name,
            "paradigm": definition.paradigm,
            "description": definition.description,
            "supportsLandmarks": definition.supports_landmarks,
            "weightReady": weight_ready(definition, directory),
            "weightPath": str(resolved) if resolved else None,
            "weightFilename": definition.weight_filename,
            "weightSha256": definition.weight_sha256,
            "prepareCommand": (
                "uv run --no-sync python -m tracking.prepare_models"
                if definition.weight_filename
                else None
            ),
        })
    return {
        "backend": "cpu",
        "availableDevices": ["cpu"],
        "modelDir": str(directory),
        "detectors": detectors,
        "trackers": list(TRACKERS.values()),
        "defaultParams": dict(DEFAULT_PARAMS),
        "supportedParams": SUPPORTED_PARAMS,
    }


_detector_lock = Lock()


def detector_lock() -> Lock:
    return _detector_lock
