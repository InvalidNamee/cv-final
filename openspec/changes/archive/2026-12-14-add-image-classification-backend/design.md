# Design

## Context

动机与交付边界见 [proposal.md](./proposal.md)。现有 [backend/main.py](../../../backend/main.py) 已集成经典图像处理路由 [backend/processing.py](../../../backend/processing.py)（负责流式请求上限、multipart 表单解析与 OpenCV 图像解码），后端依赖由 [backend/pyproject.toml](../../../backend/pyproject.toml) 通过 `uv` 管理（Python 3.13、`classification` 与 `classification-cuda` 互斥可选依赖组、`torch==2.9.1`、`torchvision==0.24.1`，并配置了 `pytest` 的 `pythonpath = ["."]`）。

当前仓库中已存在一份早期的单文件实现 `backend/classification.py` 及对应单测 `backend/tests/test_classification.py`，仅覆盖 `resnet18` 最小骨架。本设计用独立子包 `backend/classification/` 与独立测试目录 `backend/tests/classification/` 整体替代原有扁平单文件。

### 前后端分工与算法库边界
- **前后端分工**：本变更聚焦后端能力，负责媒体校验解码、本地模型加载、预处理、推理前向/反传、中间特征与热力图编码以及双语预测输出；前端实验页面将在后续独立变更中通过 `GET /api/classify/models` 与 `POST /api/classify` 对接展示。
- **算法库与设备边界**：所有模型结构、预训练权重规范与标准图像预处理全部调用 `torch` / `torchvision.models`，图像解码、伪彩映射与 PNG 编码调用 OpenCV（`cv2`），不手写网络层、CUDA/MPS 核或复杂额外可解释库依赖。CPU 为本机演示基线；MPS 与 CUDA 均须通过真实权重前向实机验证后方可标定验收通过。

## Goals / Non-Goals

**Goals:**
- 按任务拆出 `backend/classification/` 独立子包，使后续新增分割、目标检测或跟踪模块时能保持清晰的同级边界。
- 通过 `GET /api/classify/models` 暴露完整模型清单、阶段定义与本机设备探测快照。
- 对 `resnet18`、`mobilenet_v3_large`、`vit_b_16` 提供统一接口、离线双语标签、归一化前后统计、5 阶段特征图摘要及真实梯度 Grad-CAM。
- 提供多模型目录配置（`CV_MODEL_DIR`）与一键下载校验脚本 `prepare_models.py`，保证请求链路完全离线可用。

**Non-Goals:**
- 本变更不修改前端 UI 或新增 `/api/classify/compare` 多模型并跑接口。
- 不开放客户端显式强制指定 `device`（保留自动优先级选择与显式回退，课堂/脚本验证设备可在测试或受控环境中覆盖）。
- 不引入 BoW+SVM 传统分类训练、模型微调或异步任务队列。

## Decisions

### 1. 后端独立子包结构（替代扁平单文件）

将分类相关全部模块集中到 `backend/classification/`，测试集中到 `backend/tests/classification/`：

```text
backend/
├── main.py                              # FastAPI 入口：from classification import router as classification_router
├── processing.py                        # 现有公共上传读取、multipart 解析、OpenCV 解码与 /api/process
├── algorithms.py                        # 现有 OpenCV 经典算法
├── classification/                      # 图像分类独立子包
│   ├── __init__.py                      # 导出 router
│   ├── registry.py                      # 三模型定义、CV_MODEL_DIR、SHA-256 校验与按设备实例缓存
│   ├── labels.py                        # 离线 1000 类 ImageNet 中英标签加载与校验
│   ├── explain.py                       # 预处理统计、5 阶段特征图摘要与统一 Grad-CAM / 叠加图
│   ├── service.py                       # CUDA->MPS->CPU 探测、回退重跑、实例锁与耗时统计
│   ├── router.py                        # GET /api/classify/models、POST /api/classify
│   ├── prepare_models.py                # 一键下载与 SHA-256 校验 CLI
│   └── assets/
│       └── imagenet1k_labels_zh.json    # 离线 1000 类中文标签映射
├── models/                              # 默认本地权重目录
├── samples/classification/              # 本地演示样例与 manifest.json
└── tests/
    └── classification/
        ├── test_registry.py
        ├── test_labels.py
        ├── test_explain.py
        ├── test_prepare_models.py
        └── test_api.py
```

- **原因与替代方案**：Python 中若同级同时存在 `backend/classification.py` 与 `backend/classification/`，会导致导入解析冲突。因此迁移时明确删除旧的 `backend/classification.py` 与 `backend/tests/test_classification.py`，避免平铺文件随多模型扩展膨胀成难以维护的巨型单文件。`backend/main.py` 中的导入 `from classification import router as classification_router` 通过 `__init__.py` 保持不变。

### 2. 三模型注册表、多模型目录与一键权重准备

已针对当前环境 `torch 2.9.1` + `torchvision 0.24.1` 实测确认的三个模型定义如下：

| `algorithm` | 名称 | 架构族 | 权重标识 | 参数量 | 默认本地文件名 | 官方下载 URL |
| --- | --- | --- | --- | --- | --- | --- |
| `resnet18` | ResNet-18 | `cnn` | `IMAGENET1K_V1` | `11,689,512` | `resnet18-imagenet1k-v1.pth` | `https://download.pytorch.org/models/resnet18-f37072fd.pth` |
| `mobilenet_v3_large` | MobileNetV3-Large | `lightweight-cnn` | `IMAGENET1K_V1` | `5,483,032` | `mobilenet_v3_large-imagenet1k-v1.pth` | `https://download.pytorch.org/models/mobilenet_v3_large-8738ca79.pth` |
| `vit_b_16` | ViT-B/16 | `transformer` | `IMAGENET1K_V1` | `86,567,656` | `vit_b_16-imagenet1k-v1.pth` | `https://download.pytorch.org/models/vit_b_16-c867db91.pth` |

- **权重目录与旧环境变量兼容**：`registry.py` 默认使用 `CV_MODEL_DIR` 环境变量（未配置时默认指向 `backend/models/`）。为兼容早期单文件配置，若设置了 `CV_CLASSIFIER_WEIGHTS` 且请求 `algorithm == "resnet18"`，允许覆盖 `resnet18` 的权重路径，并记录提示日志鼓励迁移至 `CV_MODEL_DIR`。
- **离线加载安全**：模型构造统一使用 `models.get_model(algorithm, weights=None)`，打开本地文件先计算流式 `file_digest(..., "sha256")` 与注册表 64 位 SHA-256 比对，再执行 `torch.load(..., map_location="cpu", weights_only=True)` 与 `load_state_dict(..., strict=True)`。`mobilenet_v3_large` 与 `vit_b_16` 的完整 64 位 SHA-256 在执行 Task 1.2 下载校验后固化进 `registry.py`。
- **准备脚本**：`prepare_models.py` 支持 `uv run python -m classification.prepare_models --models all|resnet18|... [--dir ...] [--verify-only]`。下载时先写入 `.tmp` 临时文件并核对完整性，校验通过后原子重命名；请求处理链路严禁任何隐式联网下载。

[torchvision ResNet-18](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.resnet18.html) · [MobileNetV3-Large](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.mobilenet_v3_large.html) · [ViT-B/16](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.vit_b_16.html)

### 3. HTTP 接口与完整响应契约

#### `GET /api/classify/models`
始终返回 HTTP 200（即使缺少分类依赖或部分模型尚未下载权重）：
- `runtimeAvailable` (`bool`)、`availableDevices` (`["cuda"?, "mps"?, "cpu"]`)、`preferredDevice` (`"cuda" | "mps" | "cpu" | null`)、`mpsFallbackEnabled` (`bool`)、`modelDir` (`str`)；
- `models`: 数组，每项包含 `id`、`name`、`family`、`description`、`weights`、`inputSize` (`224`)、`parameterCount`、`weightFilename`、`weightSha256`、`weightReady` (`bool`)、`weightPath`、`stages`（阶段元数据列表）、`defaultParams` 与 `supportedParams`。

#### `POST /api/classify`
沿用 `image`、`algorithm`、`params` 三个 multipart 字段及 10 MiB / 4096px / 缩放长边 8192px 上限。`params` 仅允许以下键：
- `topK`: 整数 `1..10`，默认 `5`
- `includeFeatureMaps`: 布尔，默认 `true`
- `includeGradCam`: 布尔，默认 `true`
- `targetClassIndex`: 可选整数 `0..999`，默认 `null`（自动采用首选 Top-1 类别）

| 成功响应字段 | 契约说明 |
| --- | --- |
| `algorithm`、`name`、`family`、`weights` | 实际模型标识、中文可读名称、架构族与权重标识 `IMAGENET1K_V1` |
| `backend`、`params` | 实际完成本次推理的 `"cuda"` / `"mps"` / `"cpu"`，以及实际生效参数快照 |
| `input` | 解码后的原始图像 `width`、`height` |
| `timingMs` | `decodeMs`、`preprocessMs`、`inferenceMs`、`explainMs`、`totalMs`（非负浮点毫秒数） |
| `preprocessing` | `cropImageBase64`（224×224 RGB PNG）、`tensorShape`（`[1, 3, 224, 224]`）、`mean`、`std`、`rawStats`（归一化前 `[0, 1]` 空间三通道 `min`/`max`/`mean`/`std`）、`normalizedStats`（归一化后三通道 `min`/`max`/`mean`/`std`） |
| `predictions` | 降序数组，每项含 `classIndex`、`label`、`labelZh`、`logit`、`score` |
| `featureMaps` | 开启时含 `stages`（5 个空间阶段：`id`、`label`、`layerName`、`shape`、`activationSummary`、`meanMapBase64`、`topChannelsBase64`、`topChannelIndices`）与 `globalFeature`（`layerName`、`shape`、`l2Norm`、`mean`、`std`、`activeRatio`）；关闭时为 `null` |
| `gradCam` | 开启时含 `method`（`"grad-cam"`）、`layerName`、`targetClassIndex`、`targetLabel`、`targetLabelZh`、`heatmapBase64`（224×224 PNG）、`overlayBase64`（224×224 PNG）；关闭时为 `null` |

### 4. 分阶段特征图与统一 Grad-CAM 实现

三模型经本机 `torchvision` 实测确认的 Hook 阶段、空间尺寸与 Grad-CAM 目标层如下：

| 模型 | Stage 1 | Stage 2 | Stage 3 | Stage 4 | Stage 5 | Grad-CAM 目标层 | 全局特征层 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `resnet18` | `conv1` `(1,64,112,112)` | `layer1` `(1,64,56,56)` | `layer2` `(1,128,28,28)` | `layer3` `(1,256,14,14)` | `layer4` `(1,512,7,7)` | `layer4` | `avgpool` `(1,512,1,1)` |
| `mobilenet_v3_large` | `features.0` `(1,16,112,112)` | `features.3` `(1,24,56,56)` | `features.6` `(1,40,28,28)` | `features.12` `(1,112,14,14)` | `features.16` `(1,960,7,7)` | `features.16` | `avgpool` `(1,960,1,1)` |
| `vit_b_16` | `conv_proj` `(1,768,14,14)` | `encoder_layer_2` `(1,197,768)` | `encoder_layer_5` `(1,197,768)` | `encoder_layer_8` `(1,197,768)` | `encoder_layer_11` `(1,197,768)` | `encoder.layers.encoder_layer_11.ln_1` | `encoder.ln` CLS `(1,768)` |

- **ViT 空间张量统一转换**：Transformer 编码器输出形状为 `(1, 197, 768)`，其中下标 `0` 为 `[CLS]` token，其余 `196` 个 patch tokens 经 `tokens[:, 1:, :].transpose(1, 2).reshape(1, 768, 14, 14)` 重排为标准 `(1, C, H, W)` 空间特征图，从而与 CNN 共用一套热力图、Top-4 通道筛选与 Grad-CAM 流水线；全局特征 `globalFeature` 从 `encoder.ln` 取 `[:, 0, :]` 的 CLS 向量（CNN 则从 `avgpool` 展平）。
- **特征图编码**：对每个空间阶段计算全部元素 `min`/`max`/`mean`/`std` 与正值激活占比 `activeRatio`；沿通道求均值得到单通道图并归一化后用 `cv2.applyColorMap(..., cv2.COLORMAP_JET)` 上采样至统一展示尺寸（如 112×112，使用最近邻插值保留网格区块语义）；按通道平均激活能量选出 Top-4 通道索引，拼成带白色细分隔线的 2×2 伪彩通道拼图 PNG。
- **统一 Grad-CAM（无参数梯度污染）**：
  - 加载模型后将全部参数设为 `requires_grad_(False)`（推理与解释期间永不给模型参数产生 `.grad`）；
  - 当 `includeGradCam=false` 时运行于 `torch.inference_mode()`；
  - 当 `includeGradCam=true` 时令输入张量启用梯度，在 `torch.enable_grad()` 下前向，并通过 `torch.autograd.grad(logits[0, target_idx], target_activation)` 求真实梯度。ViT 的最终分类头只读取 CLS，故在最后一个编码块内取自注意力之前的 `ln_1` 输出，此时图块 token 仍能影响最终 CLS。五阶段摘要继续使用编码块的输出。把空间梯度按高、宽求均值作为通道权重，计算带权激活的通道和并取 ReLU，再归一化、双线性上采样和伪彩映射至 224×224。全零梯度对应统一的最低热力值。最后用 `cv2.addWeighted(crop_bgr, 0.55, heat_bgr, 0.45, 0)` 生成叠加图。
- **并发与清理保证**：同一模型设备缓存条目保存模型和实例锁。注册 Hook、前向与反传均在锁内完成。Hook 在 `finally` 中移除并清空中间张量引用。

### 5. 离线中英标签、样例素材与设备回退

- **离线双语标签**：`backend/classification/assets/imagenet1k_labels_zh.json` 存放按 ImageNet-1K 索引 `0..999` 顺序排列的 1000 条中文类别名称，加载时严格校验长度为 1000 且每项为非空字符串。
- **内置样例集**：在 `backend/samples/classification/` 放入 3–5 张明确许可、贴合 ImageNet-1K 类别的本地示例图像（如犬只、猫/鸟、汽车/物品等）及 `manifest.json`，用于单元测试、README 演示与 CPU/MPS 实机验收。
- **设备优先级与完整回退**：沿用 `cuda → mps → cpu` 顺序探测；若检测到 `PYTORCH_ENABLE_MPS_FALLBACK` 未处于关闭状态则跳过 `mps` 防止静默回退掩盖结果。当目标设备前向、特征提取或反传捕获到设备兼容或显存错误时，释放该步状态并在下一候选设备从模型前向起完整重跑（包括特征图与 Grad-CAM），保证所有返回产物均真实产自 `backend` 标称设备。

## Risks / Trade-offs

- **[Risk] `vit_b_16` 权重文件约 330 MB 且特征/反传显存开销明显高于 ResNet-18** → **Mitigation**：模型按首次请求惰性加载并在进程内按 `(algorithm, device)` 缓存；前端/脚本支持仅通过 `prepare_models.py --models resnet18` 或 `--models all` 分批准备权重；关闭 `includeGradCam` 时自动切回轻量 `torch.inference_mode()`。
- **[Risk] 同一模型单实例 `threading.Lock()` 在高频并发请求时可能串行排队** → **Mitigation**：不同模型与不同设备拥有各自独立锁；单张 224×224 图像在 CPU/MPS 推理及 Grad-CAM 耗时仅数十毫秒，满足本机课程演示并发需求，同时彻底杜绝 Hook 相互干扰。
- **[Risk] 多模型同时上线导致旧版 `CV_CLASSIFIER_WEIGHTS` 单文件配置冲突** → **Mitigation**：以 `CV_MODEL_DIR` 目录作为统一配置入口，仅在请求 `resnet18` 时保留对 `CV_CLASSIFIER_WEIGHTS` 的向下兼容读取，防止把 `resnet18` 权重误加载给其它模型。
- **[Risk] 缺少真实 NVIDIA GPU 主机时 CUDA 路径无法实机前向验证** → **Mitigation**：单测对设备回退逻辑进行独立验证；`tasks.md` 将 CPU、MPS 与 CUDA 实机验收明确拆分，CUDA 在对应宿主可用前保持未勾选而不假标完成。

## Migration Plan

1. 创建 `backend/classification/` 子包与 `backend/tests/classification/`，实现多模型注册、一键权重准备脚本、离线双语标签、样例集、特征图与统一 Grad-CAM 可解释、查询与推理接口。
2. 更新 `backend/main.py` 从 `classification` 子包导入路由并删除旧的扁平 `backend/classification.py` 与 `backend/tests/test_classification.py`。
3. 同步更新 `backend/ALGORITHMS.md`、`backend/API.md` 与 `README.md`，并在全量 pytest 通过后分别在 CPU 与 MPS 完成三模型实机验收。
- **回滚策略**：未涉及数据库 schema 或前端路由变更，若需恢复可回退至变更前提交或保留 `CV_CLASSIFIER_WEIGHTS` 兼容路径仅加载 `resnet18`。
