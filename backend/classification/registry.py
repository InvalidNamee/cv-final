import logging
import os
from dataclasses import dataclass
from functools import lru_cache
from hashlib import file_digest
from pathlib import Path
from pickle import UnpicklingError
from threading import Lock

from fastapi import HTTPException


logger = logging.getLogger(__name__)
DEFAULT_MODEL_DIR = Path(__file__).resolve().parents[1] / "models"
WEIGHTS = "IMAGENET1K_V1"
INPUT_SIZE = 224
CLASS_COUNT = 1000
WEIGHT_ERROR = "分类权重不可用，请在 backend 运行 uv run python -m classification.prepare_models --models all"


@dataclass(frozen=True)
class Stage:
    id: str
    label: str
    layerName: str


@dataclass(frozen=True)
class ModelDefinition:
    name: str
    family: str
    description: str
    parameter_count: int
    filename: str
    sha256: str
    url: str
    stages: tuple[Stage, ...]
    global_layer: str
    grad_cam_layer: str
    token_grid: tuple[int, int] | None = None
    model_kwargs: dict[str, object] | None = None
    detail_nodes: tuple[Stage, ...] = ()


def _googlenet_detail_nodes():
    stem = (
        Stage("stem_conv1", "Stem Conv1 (7×7, s=2)", "conv1"),
        Stage("stem_maxpool1", "Stem MaxPool1 (3×3, s=2)", "maxpool1"),
        Stage("stem_conv2", "Stem Conv2 (1×1)", "conv2"),
        Stage("stem_conv3", "Stem Conv3 (3×3)", "conv3"),
        Stage("stem_maxpool2", "Stem MaxPool2 (3×3, s=2)", "maxpool2"),
    )
    blocks = tuple(
        node
        for block in ("3a", "3b", "4a", "4b", "4c", "4d", "4e", "5a", "5b")
        for node in (
            Stage(f"{block}_b1", f"Inception {block} 分支 1 (1×1)", f"inception{block}.branch1"),
            Stage(f"{block}_b2_reduce", f"Inception {block} 分支 2 瓶颈 (1×1)", f"inception{block}.branch2.0"),
            Stage(f"{block}_b2_conv", f"Inception {block} 分支 2 (3×3)", f"inception{block}.branch2.1"),
            Stage(f"{block}_b3_reduce", f"Inception {block} 分支 3 瓶颈 (1×1)", f"inception{block}.branch3.0"),
            Stage(f"{block}_b3_conv", f"Inception {block} 分支 3 (3×3 替代 5×5)", f"inception{block}.branch3.1"),
            Stage(f"{block}_b4_pool", f"Inception {block} 分支 4 池化 (3×3)", f"inception{block}.branch4.0"),
            Stage(f"{block}_b4_proj", f"Inception {block} 分支 4 投影 (1×1)", f"inception{block}.branch4.1"),
            Stage(f"{block}_concat", f"Inception {block} Concat 拼接", f"inception{block}"),
        )
    )
    return stem + blocks + (
        Stage("maxpool3", "MaxPool3 (3×3, s=2)", "maxpool3"),
        Stage("maxpool4", "MaxPool4 (2×2, s=2)", "maxpool4"),
    )


def _alexnet_detail_nodes():
    return (
        Stage("conv1", "Conv1 (11×11, s=4)", "features.0"),
        Stage("pool1", "MaxPool1 (3×3, s=2)", "features.2"),
        Stage("conv2", "Conv2 (5×5, p=2)", "features.3"),
        Stage("pool2", "MaxPool2 (3×3, s=2)", "features.5"),
        Stage("conv3", "Conv3 (3×3, p=1)", "features.6"),
        Stage("conv4", "Conv4 (3×3, p=1)", "features.8"),
        Stage("conv5", "Conv5 (3×3, p=1)", "features.10"),
        Stage("pool5", "MaxPool5 (3×3, s=2)", "features.12"),
    )


def _vgg16_detail_nodes():
    specs = (
        (1, ((1, "features.0"), (2, "features.2")), "features.4"),
        (2, ((1, "features.5"), (2, "features.7")), "features.9"),
        (3, ((1, "features.10"), (2, "features.12"), (3, "features.14")), "features.16"),
        (4, ((1, "features.17"), (2, "features.19"), (3, "features.21")), "features.23"),
        (5, ((1, "features.24"), (2, "features.26"), (3, "features.28")), "features.30"),
    )
    return tuple(
        node
        for block_idx, convs, pool_layer in specs
        for node in (
            *(Stage(f"conv{block_idx}_{sub}", f"Conv{block_idx}_{sub} (3×3)", layer) for sub, layer in convs),
            Stage(f"pool{block_idx}", f"MaxPool{block_idx} (2×2, s=2)", pool_layer),
        )
    )


def _resnet18_detail_nodes():
    # BasicBlock invokes self.relu twice in forward(), so capture bn1, bn2, downsample, and block output.
    nodes = [
        Stage("stem_conv1", "Stem Conv1 + BN1 (7×7, s=2)", "bn1"),
        Stage("stem_maxpool", "Stem MaxPool (3×3, s=2)", "maxpool"),
    ]
    for stage_idx in range(1, 5):
        for block_idx in range(2):
            prefix = f"l{stage_idx}_b{block_idx}"
            base = f"layer{stage_idx}.{block_idx}"
            nodes.append(Stage(f"{prefix}_conv1", f"Layer{stage_idx}.{block_idx} Conv1 + BN1 (3×3)", f"{base}.bn1"))
            nodes.append(Stage(f"{prefix}_conv2", f"Layer{stage_idx}.{block_idx} Conv2 + BN2 F(x)", f"{base}.bn2"))
            if stage_idx > 1 and block_idx == 0:
                nodes.append(Stage(f"{prefix}_downsample", f"Layer{stage_idx}.{block_idx} 投影捷径 (1×1, s=2)", f"{base}.downsample"))
            nodes.append(Stage(f"{prefix}_out", f"Layer{stage_idx}.{block_idx} 残差合流 F(x)+x", base))
    return tuple(nodes)


def _mobilenet_v3_detail_nodes():
    nodes = [Stage("stem", "Stem Conv (3→16, 3×3, s=2)", "features.0")]
    se_blocks = {4, 5, 6, 11, 12, 13, 14, 15}
    for idx in range(1, 16):
        prefix = f"bneck{idx}"
        layer = f"features.{idx}"
        if idx == 1:
            nodes.extend((
                Stage(f"{prefix}_dwconv", f"Bneck {idx} 3×3 DWConv", f"{layer}.block.0"),
                Stage(f"{prefix}_project", f"Bneck {idx} 1×1 投影", f"{layer}.block.1"),
                Stage(f"{prefix}_out", f"Bneck {idx} 输出", layer),
            ))
            continue
        nodes.append(Stage(f"{prefix}_expand", f"Bneck {idx} 1×1 Expand", f"{layer}.block.0"))
        nodes.append(Stage(f"{prefix}_dwconv", f"Bneck {idx} DWConv", f"{layer}.block.1"))
        if idx in se_blocks:
            nodes.append(Stage(f"{prefix}_se", f"Bneck {idx} SE 通道注意力", f"{layer}.block.2"))
            nodes.append(Stage(f"{prefix}_project", f"Bneck {idx} 1×1 线性投影", f"{layer}.block.3"))
        else:
            nodes.append(Stage(f"{prefix}_project", f"Bneck {idx} 1×1 线性投影", f"{layer}.block.2"))
        nodes.append(Stage(f"{prefix}_out", f"Bneck {idx} 输出", layer))
    nodes.append(Stage("last_conv", "末层 1×1 投影 (160→960)", "features.16"))
    return tuple(nodes)


# 对应模块的输入。保留 detail_nodes 中各模块输出的既有含义。
VIT_RESIDUAL_INPUTS = (
    Stage("tokens", "含位置编码的初始序列", "encoder.layers.encoder_layer_0"),
    *(Stage(f"enc{i + 1}_add1", f"Encoder {i + 1} 第一次残差", f"encoder.layers.encoder_layer_{i}.ln_2")
      for i in range(12)),
)


def _vit_b_16_detail_nodes():
    nodes = [Stage("conv_proj", "Patch Embedding (16×16 投影)", "conv_proj")]
    for idx in range(12):
        prefix = f"enc{idx + 1}"
        layer = f"encoder.layers.encoder_layer_{idx}"
        nodes.extend((
            Stage(f"{prefix}_ln1", f"Encoder {idx + 1} LN1", f"{layer}.ln_1"),
            Stage(f"{prefix}_msa", f"Encoder {idx + 1} 多头自注意力 MSA", f"{layer}.self_attention"),
            Stage(f"{prefix}_ln2", f"Encoder {idx + 1} LN2", f"{layer}.ln_2"),
            Stage(f"{prefix}_mlp", f"Encoder {idx + 1} MLP 前馈", f"{layer}.mlp"),
            Stage(f"{prefix}_out", f"Encoder {idx + 1} Add2 输出", layer),
        ))
    return tuple(nodes)


MODELS = {
    "resnet18": ModelDefinition(
        "ResNet-18", "cnn", "通过残差连接堆叠卷积块", 11_689_512,
        "resnet18-imagenet1k-v1.pth",
        "f37072fd47e89c5e827621c5baffa7500819f7896bbacec160b1a16c560e07ec",
        "https://download.pytorch.org/models/resnet18-f37072fd.pth",
        (
            Stage("stem", "初始卷积", "conv1"),
            Stage("layer1", "残差阶段 1", "layer1"),
            Stage("layer2", "残差阶段 2", "layer2"),
            Stage("layer3", "残差阶段 3", "layer3"),
            Stage("layer4", "残差阶段 4", "layer4"),
        ),
        "avgpool", "layer4",
        detail_nodes=_resnet18_detail_nodes(),
    ),
    "mobilenet_v3_large": ModelDefinition(
        "MobileNetV3-Large", "lightweight-cnn", "使用深度可分离卷积、倒残差块与通道注意力", 5_483_032,
        "mobilenet_v3_large-imagenet1k-v1.pth",
        "8738ca797c879b547d18bbd15da5736ff2557b2036a9af72225393ca61759a04",
        "https://download.pytorch.org/models/mobilenet_v3_large-8738ca79.pth",
        (
            Stage("stem", "初始卷积", "features.0"),
            Stage("stride4", "四倍下采样特征", "features.3"),
            Stage("stride8", "八倍下采样特征", "features.6"),
            Stage("stride16", "十六倍下采样特征", "features.12"),
            Stage("projection", "末层通道投影", "features.16"),
        ),
        "avgpool", "features.16",
        detail_nodes=_mobilenet_v3_detail_nodes(),
    ),
    "vit_b_16": ModelDefinition(
        "ViT-B/16", "transformer", "将图像切成 16×16 图块，由自注意力编码并使用 CLS token 分类", 86_567_656,
        "vit_b_16-imagenet1k-v1.pth",
        "c867db91d3e12c6cbadabb610d73c24a546bf82d8c03a9fea34f43a712ddb0e9",
        "https://download.pytorch.org/models/vit_b_16-c867db91.pth",
        (
            Stage("patches", "图块投影", "conv_proj"),
            Stage("encoder3", "第 3 个编码块", "encoder.layers.encoder_layer_2"),
            Stage("encoder6", "第 6 个编码块", "encoder.layers.encoder_layer_5"),
            Stage("encoder9", "第 9 个编码块", "encoder.layers.encoder_layer_8"),
            Stage("encoder12", "第 12 个编码块", "encoder.layers.encoder_layer_11"),
        ),
        "encoder.ln", "encoder.layers.encoder_layer_11.ln_1", (14, 14),
        detail_nodes=_vit_b_16_detail_nodes(),
    ),
    "alexnet": ModelDefinition(
        "AlexNet", "cnn", "使用五层卷积与三个全连接层完成分类", 61_100_840,
        "alexnet-imagenet1k-v1.pth",
        "7be5be791159472b1fbf3c69796f7cb30dca7ad8466c2df70058c37116cdee02",
        "https://download.pytorch.org/models/alexnet-owt-7be5be79.pth",
        tuple(Stage(f"conv{i}", f"第 {i} 层卷积", f"features.{layer}")
              for i, layer in enumerate((0, 3, 6, 8, 10), 1)),
        "avgpool", "features.10",
        detail_nodes=_alexnet_detail_nodes(),
    ),
    "vgg16": ModelDefinition(
        "VGG-16", "cnn", "堆叠多个 3×3 卷积学习多尺度特征", 138_357_544,
        "vgg16-imagenet1k-v1.pth",
        "397923af8e79cdbb6a7127f12361acd7a2f83e06b05044ddf496e83de57a5bf0",
        "https://download.pytorch.org/models/vgg16-397923af.pth",
        tuple(Stage(f"block{i}", f"第 {i} 个卷积块", f"features.{layer}")
              for i, layer in enumerate((4, 9, 16, 23, 28), 1)),
        "avgpool", "features.28",
        model_kwargs={"init_weights": False},
        detail_nodes=_vgg16_detail_nodes(),
    ),
    "googlenet": ModelDefinition(
        "GoogLeNet", "cnn", "使用 Inception 模块并行提取多尺度特征", 6_624_904,
        "googlenet-imagenet1k-v1.pth",
        "1378be20a8e875cf1568b8a71654e704449655e34711a959a38b04fb34905cef",
        "https://download.pytorch.org/models/googlenet-1378be20.pth",
        (
            Stage("stem", "初始卷积", "conv1"),
            Stage("inception3b", "Inception 3b", "inception3b"),
            Stage("inception4c", "Inception 4c", "inception4c"),
            Stage("inception4e", "Inception 4e", "inception4e"),
            Stage("inception5b", "Inception 5b", "inception5b"),
        ),
        "avgpool", "inception5b",
        model_kwargs={"aux_logits": False, "init_weights": False, "transform_input": True},
        detail_nodes=_googlenet_detail_nodes(),
    ),
}
_loaded_models = {}
_model_lock = Lock()


def classification_runtime():
    try:
        import torch
        from torchvision import models
        from torchvision.transforms import functional
    except (ImportError, OSError, RuntimeError, AttributeError) as error:
        logger.warning("分类依赖无法加载：%s", error)
        raise HTTPException(503, "分类依赖不可用，请按 README 安装对应依赖并准备本地权重") from error
    return torch, models, functional


def model_dir():
    path = os.getenv("CV_MODEL_DIR")
    return Path(path).expanduser().resolve() if path else DEFAULT_MODEL_DIR


def model_path(algorithm, definition, directory=None):
    if directory is None:
        override = os.getenv("CV_CLASSIFIER_WEIGHTS") if algorithm == "resnet18" else None
        if override:
            logger.debug("ResNet-18 使用 CV_CLASSIFIER_WEIGHTS，建议迁移至 CV_MODEL_DIR")
            return Path(override).expanduser().resolve()
        directory = model_dir()
    return directory / definition.filename


def verify_weight(stream, sha256):
    if file_digest(stream, "sha256").hexdigest() != sha256:
        raise ValueError("权重 SHA-256 不匹配")


def weight_revision(path):
    stat = path.stat()
    return stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


@lru_cache(maxsize=16)
def _verified_path(path, sha256, revision):
    with path.open("rb") as stream:
        verify_weight(stream, sha256)


def weight_ready(path, definition):
    try:
        _verified_path(path, definition.sha256, weight_revision(path))
    except (OSError, ValueError):
        return False
    return True


def load_model_on_cpu(torch, models, algorithm, definition, path):
    try:
        with path.open("rb") as source:
            verify_weight(source, definition.sha256)
            source.seek(0)
            state_dict = torch.load(source, map_location="cpu", weights_only=True)
        model = models.get_model(algorithm, weights=None, **(definition.model_kwargs or {}))
        if algorithm == "googlenet":
            # Keep torchvision's inference network without its training-only auxiliary heads.
            state_dict = {key: value for key, value in state_dict.items() if not key.startswith(("aux1.", "aux2."))}
        model.load_state_dict(state_dict, strict=True)
    except (OSError, EOFError, UnpicklingError, RuntimeError, ValueError, TypeError) as error:
        logger.warning("无法加载 %s 权重：%s", algorithm, error)
        raise HTTPException(503, WEIGHT_ERROR) from error
    return model.eval().requires_grad_(False)


def model_on_device(torch, models, algorithm, definition, path, device):
    key = algorithm, path, device
    with _model_lock:
        try:
            revision = weight_revision(path)
        except OSError as error:
            _loaded_models.pop(key, None)
            raise HTTPException(503, WEIGHT_ERROR) from error
        cached = _loaded_models.get(key)
        if cached is None or cached[0] != revision:
            _loaded_models.pop(key, None)
            model = load_model_on_cpu(torch, models, algorithm, definition, path)
            cached = revision, (model.to(device), Lock())
            _loaded_models[key] = cached
        return cached[1]
