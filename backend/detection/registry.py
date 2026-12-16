"""目标检测方法清单、离线权重与运行环境检测。"""

import logging
import os
from dataclasses import dataclass
from functools import lru_cache
from hashlib import file_digest
from pathlib import Path
from threading import Lock

from fastapi import HTTPException

logger = logging.getLogger(__name__)

DEFAULT_MODEL_DIR = Path(__file__).resolve().parents[1] / "models"
WEIGHT_ERROR = "目标检测权重不可用，请在 backend 运行 uv run python -m detection.prepare_models --models all"
DEPENDENCY_ERROR = "目标检测依赖不可用，请按 README 安装对应依赖并准备本地权重"
PERSON_HOG = "person-hog"
COCO_80 = "coco-80"


@dataclass(frozen=True)
class MethodDefinition:
    id: str
    name: str
    group: str
    family: str
    description: str
    paradigm: str
    label_space: str
    weight_filename: str | None = None
    weight_sha256: str | None = None
    weight_url: str | None = None
    parameter_count: int | None = None
    stages: tuple[tuple[str, str], ...] = ()


METHODS = {
    "sliding_window_hog": MethodDefinition(
        "sliding_window_hog", "滑窗 HOG + SVM", "traditional", "sliding-window",
        "图像金字塔逐尺度滑窗，对每个窗口计算 HOG 描述子并由默认行人 SVM 判别，再用 NMS 合并重叠框。",
        "traditional", PERSON_HOG,
        stages=(
            ("pyramid", "尺度金字塔"), ("windows", "滑窗采样"), ("hog", "HOG 描述子"),
            ("svm", "SVM 评分"), ("nms", "重叠框抑制"), ("detections", "行人检测框"),
        ),
    ),
    "selective_search": MethodDefinition(
        "selective_search", "选择性搜索", "traditional", "region-proposal",
        "用图分割得到初始超像素区域，再按颜色、纹理、尺寸和填充相似度层次合并，输出候选区域框。",
        "traditional", "region-proposals",
        stages=(("segmentation", "初始过分割"), ("merge", "层次合并"), ("candidates", "候选框")),
    ),
    "fasterrcnn_resnet50_fpn_v2": MethodDefinition(
        "fasterrcnn_resnet50_fpn_v2", "Faster R-CNN (ResNet-50 FPN V2)", "deep", "two-stage",
        "ResNet-50 残差骨干与 FPN 多尺度融合后，由 RPN 生成区域提议，经 RoIAlign 对齐再由分类和框回归双头输出检测框。",
        "deep", COCO_80,
        "fasterrcnn_resnet50_fpn_v2_coco-dd69338a.pth",
        "dd69338a24b8d7381807e247652bdc356325bcbaf1cd3e092e00e0a1a58706bf",
        "https://download.pytorch.org/models/fasterrcnn_resnet50_fpn_v2_coco-dd69338a.pth",
        43_646_298,
        (
            ("preprocess", "输入标准化"), ("backbone", "残差骨干"), ("fpn", "FPN 多尺度融合"),
            ("rpn", "区域提议"), ("roi", "RoIAlign 对齐"), ("heads", "分类与框回归双头"),
            ("nms", "分类别抑制"), ("detections", "检测框"),
        ),
    ),
    "yolov8n": MethodDefinition(
        "yolov8n", "YOLOv8n", "deep", "one-stage",
        "单阶段端到端检测：C2f 与 SPPF 骨干提取特征，自顶向下与自底向上融合后由三个尺度同时预测类别和框。",
        "deep", COCO_80,
        "yolov8n.pt",
        "f59b3d833e2ff32e194b5bb8e08d211dc7c5bdf144b90d2c8412c47ccfc83b36",
        "https://github.com/ultralytics/assets/releases/download/v8.3.0/yolov8n.pt",
        3_157_200,
        (
            ("preprocess", "等比缩放补边"), ("backbone", "C2f 与 SPPF 骨干"),
            ("topDown", "自顶向下融合"), ("bottomUp", "自底向上融合"),
            ("heads", "三尺度预测头"), ("nms", "解码与抑制"), ("detections", "检测框"),
        ),
    ),
}

TRADITIONAL_METHODS = {key: value for key, value in METHODS.items() if value.paradigm == "traditional"}
DEEP_METHODS = {key: value for key, value in METHODS.items() if value.paradigm == "deep"}

_DEPENDENCY_ERRORS = {
    "cuda": (
        "no kernel image is available", "not compiled with cuda enabled", "cuda driver version is insufficient",
        "found no nvidia driver", "cuda error: invalid device ordinal", "cuda error: operation not supported",
        "cuda out of memory", "not implemented for 'cuda'", "from the 'cuda' backend", "cudnn_status_not_supported",
    ),
    "mps": (
        "not currently implemented for the mps device", "not implemented for 'mps'", "from the 'mps' backend",
        "not linked with support for mps devices", "mps backend is not available", "mps backend out of memory",
        "mps not implemented",
    ),
}


def mps_fallback_enabled():
    return os.getenv("PYTORCH_ENABLE_MPS_FALLBACK", "0") not in {"", "0"}


def device_candidates(torch):
    if torch.cuda.is_available():
        yield "cuda"
    if torch.backends.mps.is_available() and not mps_fallback_enabled():
        yield "mps"
    yield "cpu"


def device_failure(torch, device, error):
    return device != "cpu" and (
        isinstance(error, torch.OutOfMemoryError)
        or any(fragment in str(error).lower() for fragment in _DEPENDENCY_ERRORS[device])
    )


def model_dir():
    path = os.getenv("CV_MODEL_DIR")
    return Path(path).expanduser().resolve() if path else DEFAULT_MODEL_DIR


def model_path(definition: MethodDefinition, directory=None):
    if definition.weight_filename is None:
        return None
    return (directory or model_dir()) / definition.weight_filename


def verify_weight(stream, sha256):
    if file_digest(stream, "sha256").hexdigest() != sha256:
        raise ValueError("权重 SHA-256 不匹配")


def weight_revision(path):
    stat = path.stat()
    return stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


@lru_cache(maxsize=8)
def _verified_path(path, sha256, revision):
    with path.open("rb") as stream:
        verify_weight(stream, sha256)


def weight_ready(definition: MethodDefinition, directory=None):
    path = model_path(definition, directory)
    if path is None:
        return True
    try:
        _verified_path(path, definition.weight_sha256, weight_revision(path))
    except (OSError, ValueError):
        return False
    return True


def deep_runtime():
    try:
        import torch
        from torchvision.models import detection
        from torchvision.models.detection import FasterRCNN_ResNet50_FPN_V2_Weights
    except (ImportError, OSError, RuntimeError, AttributeError) as error:
        logger.warning("目标检测深度依赖无法加载：%s", error)
        raise HTTPException(503, DEPENDENCY_ERROR) from error
    return torch, detection, FasterRCNN_ResNet50_FPN_V2_Weights


def yolo_runtime():
    # Ultralytics 首次导入会在 HOME 下写设置文件；统一放到后端可写的缓存目录，避免额外副作用。
    os.environ.setdefault("YOLO_CONFIG_DIR", str(Path(__file__).resolve().parents[1] / ".cache" / "ultralytics"))
    try:
        from ultralytics import YOLO
    except (ImportError, OSError, RuntimeError, AttributeError) as error:
        logger.warning("Ultralytics 依赖无法加载：%s", error)
        raise HTTPException(503, "Ultralytics 依赖不可用，请按 README 安装 detection 额外依赖并准备本地 YOLOv8n 权重") from error
    return YOLO


def ultralytics_available():
    try:
        yolo_runtime()
    except HTTPException:
        return False
    return True


def selective_search_available():
    try:
        import cv2
    except ImportError:
        return False
    return hasattr(getattr(cv2, "ximgproc", None), "segmentation")


def _method_entry(definition: MethodDefinition, directory, devices, available_devices):
    entry = {
        "id": definition.id,
        "name": definition.name,
        "group": definition.group,
        "family": definition.family,
        "description": definition.description,
        "paradigm": definition.paradigm,
        "labelSpace": definition.label_space,
        "parameterCount": definition.parameter_count,
        "stages": [{"id": stage_id, "label": label} for stage_id, label in definition.stages],
        "dependencyReady": available_devices,
        "availableDevices": devices if available_devices else [],
        "weightReady": weight_ready(definition, directory),
        "weightPath": str(model_path(definition, directory)) if definition.weight_filename else None,
        "weightFilename": definition.weight_filename,
        "weightSha256": definition.weight_sha256,
        "weightUrl": definition.weight_url,
    }
    return entry


def model_status():
    directory = model_dir()
    devices = []
    torch = None
    try:
        torch, _, _ = deep_runtime()
        devices = list(device_candidates(torch))
    except HTTPException:
        pass

    entries = []
    for definition in METHODS.values():
        if definition.paradigm == "traditional":
            available = definition.id != "selective_search" or selective_search_available()
            entries.append(_method_entry(definition, directory, ["cpu"], available))
        elif definition.id == "yolov8n":
            available = bool(devices) and ultralytics_available()
            entries.append(_method_entry(definition, directory, devices, available))
        else:
            entries.append(_method_entry(definition, directory, devices, bool(devices)))
    return {
        "runtimeAvailable": bool(devices),
        "yoloAvailable": ultralytics_available(),
        "selectiveSearchAvailable": selective_search_available(),
        "availableDevices": devices,
        "preferredDevice": devices[0] if devices else None,
        "mpsFallbackEnabled": mps_fallback_enabled(),
        "modelDir": str(directory),
        "methods": entries,
    }


_model_lock = Lock()


def load_lock():
    return _model_lock


def synchronize(torch, device):
    if device == "cuda":
        torch.cuda.synchronize()
    elif device == "mps":
        torch.mps.synchronize()
