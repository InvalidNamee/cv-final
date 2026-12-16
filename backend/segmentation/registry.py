"""图像分割方法清单、离线权重与运行环境检测。"""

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
WEIGHT_ERROR = "分割权重不可用，请在 backend 运行 uv run python -m segmentation.prepare_models --models all"
DEPENDENCY_ERROR = "图像分割深度依赖不可用，请按 README 安装分类或检测额外依赖并准备本地权重"
VOC_21 = "voc-21"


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
    "threshold": MethodDefinition(
        "threshold", "阈值分割", "traditional", "threshold",
        "把灰度与固定阈值、Otsu 自动阈值或局部均值阈值逐像素比较，得到前景和背景二值掩码。",
        "traditional", "binary",
        stages=(("gray", "灰度与直方图"), ("source", "阈值来源"), ("mask", "逐像素比较"), ("result", "二值掩码")),
    ),
    "watershed": MethodDefinition(
        "watershed", "分水岭分割", "traditional", "watershed",
        "Otsu 二值化与形态学去噪后，用距离变换确定前景种子，把前景膨胀区域外的像素标为确定背景、未知带交给分水岭生长出区域边界。",
        "traditional", "watershed-regions",
        stages=(
            ("binary", "灰度与二值化"), ("distance", "去噪与距离"), ("markers", "背景与标记"),
            ("boundary", "分水岭边界"),
        ),
    ),
    "color_kmeans": MethodDefinition(
        "color_kmeans", "颜色 K-Means", "traditional", "color-clustering",
        "把全图 RGB 像素作为样本交给 K-Means，按颜色中心重新着色得到连通或不连通的颜色区域。",
        "traditional", "color-clusters",
        stages=(("samples", "像素采样"), ("clusters", "K-Means 聚类"), ("regions", "区域与色板")),
    ),
    "deeplabv3_resnet50": MethodDefinition(
        "deeplabv3_resnet50", "DeepLabV3 (ResNet-50)", "deep", "atrous-convolution",
        "ResNet-50 残差骨干提取高层特征，ASPP 用 1×1、多个膨胀率卷积和全局池化并行捕捉多尺度上下文。",
        "deep", VOC_21,
        "deeplabv3_resnet50_coco-cd0a2569.pth",
        "cd0a25694c4a0f7106b38f4938bf90a874f2f241cc410b8f63c7024399538f06",
        "https://download.pytorch.org/models/deeplabv3_resnet50_coco-cd0a2569.pth",
        42_004_074,
        (
            ("preprocess", "输入标准化"), ("backbone", "残差骨干"), ("aspp", "ASPP 多尺度上下文"),
            ("projection", "拼接投影"), ("logits", "21 类分类头"), ("mask", "语义掩码"),
        ),
    ),
    "lraspp_mobilenet_v3_large": MethodDefinition(
        "lraspp_mobilenet_v3_large", "LRASPP (MobileNetV3-Large)", "deep", "lightweight-semantic",
        "MobileNetV3-Large 倒残差骨干分出低层细节与高层语义，用全局池化门控融合后逐像素预测 21 类。",
        "deep", VOC_21,
        "lraspp_mobilenet_v3_large-d234d4ea.pth",
        "d234d4eae9d55d5f76de18b77cf0dc62c66fe5c5482758209d00f950c92bb280",
        "https://download.pytorch.org/models/lraspp_mobilenet_v3_large-d234d4ea.pth",
        3_221_538,
        (
            ("preprocess", "输入标准化"), ("backbone", "轻量骨干高低层"), ("gate", "SE 式门控"),
            ("fusion", "高低层相加"), ("logits", "21 类分类头"), ("mask", "语义掩码"),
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
    if not definition.weight_sha256:
        return False
    try:
        _verified_path(path, definition.weight_sha256, weight_revision(path))
    except (OSError, ValueError):
        return False
    return True


def deep_runtime():
    try:
        import torch
        from torchvision.models import segmentation
        from torchvision.models.segmentation import (
            DeepLabV3_ResNet50_Weights, LRASPP_MobileNet_V3_Large_Weights,
        )
    except (ImportError, OSError, RuntimeError, AttributeError) as error:
        logger.warning("图像分割深度依赖无法加载：%s", error)
        raise HTTPException(503, DEPENDENCY_ERROR) from error
    return torch, segmentation, {
        "deeplabv3_resnet50": DeepLabV3_ResNet50_Weights,
        "lraspp_mobilenet_v3_large": LRASPP_MobileNet_V3_Large_Weights,
    }


def _method_entry(definition: MethodDefinition, directory, devices, available):
    return {
        "id": definition.id,
        "name": definition.name,
        "group": definition.group,
        "family": definition.family,
        "description": definition.description,
        "paradigm": definition.paradigm,
        "labelSpace": definition.label_space,
        "parameterCount": definition.parameter_count,
        "stages": [{"id": stage_id, "label": label} for stage_id, label in definition.stages],
        "dependencyReady": bool(available),
        "availableDevices": devices if available else [],
        "weightReady": weight_ready(definition, directory),
        "weightPath": str(model_path(definition, directory)) if definition.weight_filename else None,
        "weightFilename": definition.weight_filename,
        "weightSha256": definition.weight_sha256,
        "weightUrl": definition.weight_url,
    }


def model_status():
    directory = model_dir()
    devices: list[str] = []
    try:
        torch, _, _ = deep_runtime()
        devices = list(device_candidates(torch))
    except HTTPException:
        pass

    return {
        "runtimeAvailable": bool(devices),
        "availableDevices": devices,
        "preferredDevice": devices[0] if devices else None,
        "mpsFallbackEnabled": mps_fallback_enabled(),
        "modelDir": str(directory),
        "methods": [
            _method_entry(definition, directory, ["cpu"] if definition.paradigm == "traditional" else devices,
                          definition.paradigm == "traditional" or bool(devices))
            for definition in METHODS.values()
        ],
    }


_model_lock = Lock()


def load_lock():
    return _model_lock
