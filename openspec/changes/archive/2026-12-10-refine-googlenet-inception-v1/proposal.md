# Proposal

## Why

当前图像分类工作台中的 GoogLeNet（Inception v1）存在四类可读性与架构还原问题：步骤「原理」和「代码」暴露了后端 `register_forward_hook` 抓包细节而未说明卷积核大小、步长与层定义；核心分支直接引用不透明的库属性与数组下标（如 `inception5b.branch3[1](b3_r)`）；`avgpool` 节点混写了「CNN 或 ViT」「# 或 encoder.ln(x)[:, 0]」导致单一模型语义歧义；画布仅抽样展示 4 个宏观阶段与末层 `inception5b`，未能完整反映 Inception v1 从 Stem 到 9 个 Inception 块再到全局平均池化头的真实结构。本变更以 **GoogLeNet（Inception v1）单独作为可读性重构样板**，不修改其余模型或模块。

## What Changes

- **包含范围（仅限 GoogLeNet / Inception v1，满足项目主干实验可读性与核心思想可视化要求）**：
  1. **完整 Inception v1 拓扑（Stem + 全部 9 个独立可折叠 Inception 块 + 2 次 MaxPool + Head）**：
     - `preprocess-224`（`224×224×3` 裁剪与 ImageNet 均值方差归一化）；
     - `Stem`（可折叠、默认折叠）：`conv1`（`7×7, stride=2, padding=3, 3→64`）→ `maxpool1`（`3×3, stride=2`）→ `conv2`（`1×1, 64→64`）→ `conv3`（`3×3, padding=1, 64→192`）→ `maxpool2`（`3×3, stride=2`，输出 `28×28×192`）；
     - **9 个独立可折叠 4 分支 Inception Stage**：`inception-3a`（**默认展开**，`28×28×256`）→ `inception-3b`（默认折叠，`480`）→ `maxpool3`（`3×3, stride=2`）→ `inception-4a`（`512`，原理附注训练期旁路 `aux1`）→ `inception-4b`（`512`）→ `inception-4c`（`512`）→ `inception-4d`（`528`，原理附注训练期旁路 `aux2`）→ `inception-4e`（`832`，4a–4e 默认折叠）→ `maxpool4`（`2×2, stride=2`）→ `inception-5a`（默认折叠，`832`）→ `inception-5b`（**默认展开**，`7×7×1024`）；支持按块单点展开或工作台「全部展开」浏览全部 9 个块；
     - `global-pool`（`AdaptiveAvgPool2d((1, 1))` + `Flatten`，`7×7×1024 → 1024`）→ `classify-head`（`Dropout` 推理关闭 + `Linear(1024, 1000)` + `Softmax` + 堆叠 Grad-CAM）→ 唯一主输出 `predictions`（`Top-K 双语预测`）。
  2. **后端全链路子模块特征采集（仅扩展 `googlenet` `detailNodes`）**：保持 `torchvision.models.googlenet` 官方模型及 `IMAGENET1K_V1` 本地权重推理（不手写新模型权重，兼容既有 5 阶段 `stages`），在 `featureMaps.detailNodes` 中完整采集 Stem（5 层）、9 个 Inception 块内 4 条分支与拼接输出（`9×8 = 72` 节点）以及 `maxpool3`/`maxpool4`（2 层），共 79 个真实子模块特征图与激活统计。
  3. **自包含、零歧义的「原理」「代码」与「可视化」**：
     - 彻底移除 `register_forward_hook` 胶水说明、`branch3[1]` 魔数索引与「CNN 或 ViT / `encoder.ln`」跨模型歧义文案；
     - 每一步的「原理」明确写清本层输入/输出维度、卷积核/池化窗口尺寸、步长、填充、`1×1` Bottleneck 通道压缩比及 `torchvision` 对原论文 `5×5` 分支的 `3×3` 实现说明；
     - 每一步的「代码」直接展开自包含的 PyTorch 层定义与前向计算（如 `nn.Conv2d(...)`、`nn.BatchNorm2d(...)`、`nn.MaxPool2d(...)`、`torch.cat([...], dim=1)`、`nn.AdaptiveAvgPool2d((1, 1))`、`nn.Linear(1024, 1000)`）；
     - **精简并默认开启可视化控件**：GoogLeNet 右侧「全局控件」**移除冗余的「生成特征图」（`includeFeatureMaps`）和「生成 Grad-CAM」（`includeGradCam`）开关控件**，运行 GoogLeNet 时后端默认始终产出全 79 项特征图与 Grad-CAM（后端接口继续保留这两个可选字段并默认 `true`，不影响其余模型）；GoogLeNet 右侧仅保留 `topK`（「候选类别数」）与 `targetClassIndex`（「Grad-CAM 目标类别」）并在 `classify-head`「原理」中完整解释，将 Grad-CAM 与设备耗时堆叠在 `predictions` 主输出内。
- **不包含范围（Out of Scope）**：不改动 `resnet18`、`mobilenet_v3_large`、`vit_b_16`、`vgg16`、`alexnet`、3 个传统分类算法、特征匹配拼接或基础图像处理页面；不引入新的模型权重文件或更改推理精度，待本 GoogLeNet 样板验收通过后再决定其余模型是否按此方式逐步迭代。

## Capabilities

### New Capabilities
- `image-classification-lab`: 完善图像分类工作台中 GoogLeNet（Inception v1）的全链路 9 块可折叠拓扑、全子模块中间特征采集，以及自包含、无歧义的层定义代码与原理讲解规范。

### Modified Capabilities
- （无，本仓库主规范目录下尚未归档该能力增量）

## Impact

- **后端影响**：
  - [registry.py](../../../backend/classification/registry.py)：扩展 `MODELS["googlenet"].detail_nodes` 至 79 个 PyTorch 原生子模块，不改变 `stages` 与权重校验逻辑；
  - [API.md](../../../backend/API.md) 与 [test_explain.py](../../../backend/tests/classification/test_explain.py)：补充 GoogLeNet 全量 `detailNodes` 文档说明与单测断言。
- **前端影响**：
  - 新增 [googlenetExperiment.ts](../../../frontend/src/algorithms/googlenetExperiment.ts)：以声明式层规格与块表定义 GoogLeNet 的 `Stem` + 9 个 Inception 块完整拓扑及每步自包含「原理」「代码」文案；
  - [classification.ts](../../../frontend/src/operations/backend/classification.ts) 与 [classificationExperiments.ts](../../../frontend/src/algorithms/classificationExperiments.ts)：复用通用细节操作并接入 GoogLeNet 专属实验定义（不触碰其余 8 个模型）；
  - [pipelineCanvas.test.ts](../../../frontend/tests/workspace/pipelineCanvas.test.ts) 与 [ClassificationWorkspace.test.ts](../../../frontend/tests/workspace/ClassificationWorkspace.test.ts)：验证 GoogLeNet 9 块全展开/默认态正交无碰撞布局、自包含代码规范检查与零跨模型歧义文案。
