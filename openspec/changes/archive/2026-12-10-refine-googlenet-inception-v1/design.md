# Design

## Context

见 [proposal.md](proposal.md) `Why`。既有平台已完成统一 `PipelineWorkspace`、「原理 / 代码 / 可视化」三栏渲染器、`.wb-*` 主题样式与 `featureMaps.detailNodes` 后端 Hook 通道。当前仅需以 GoogLeNet（Inception v1）为单一重构样板，在保持其余 8 个模型与工作区框架不动的前提下，将后端捕获范围、前端拓扑粒度及教学代码可读性打磨到位。

## Goals / Non-Goals

**Goals:**
- 以官方 `torchvision.models.googlenet` + `IMAGENET1K_V1`（本地校验加载）完成真实推理与全链路中间产物提取，按 CPU / MPS / CUDA 自动选择设备，禁用隐式静默回退；
- 在前端忠实呈现 Inception v1 完整 DAG（`preprocess-224` → `Stem` → `3a`、`3b` → `maxpool3` → `4a`–`4e` → `maxpool4` → `5a`、`5b` → `avgpool` → `classify-head` → `predictions`），9 个 Inception 块全部建为独立可折叠 4 分支 Stage（默认展开 `3a` 与 `5b`），支持单步/全量运行与一次请求缓存复用；
- 让每一步的「原理」「代码」成为独立、直观的 PyTorch 教学定义（显式参数值、输入输出形状、自包含 `nn.Conv2d`/`MaxPool2d`/`AdaptiveAvgPool2d`/`Linear` 代码），消除 Hook 抓包、数组下标与跨模型文案；
- 严格遵循唯一主输出 `outputNodeIds: ['predictions']`，并在其内部堆叠 Grad-CAM（含开关跳过态及候选类别对比切换）、设备与 `totalMs` 耗时。

**Non-Goals:**
- 不在本次变更修改 `resnet18`、`mobilenet_v3_large`、`vit_b_16`、`vgg16`、`alexnet` 与传统方法；
- 不在服务端重新实现 GoogLeNet 模型结构或重新生成模型权重；
- 不修改现有 `featureMaps.stages` 契约，避免影响既有后端 API 兼容性。

## Decisions

### 1. 后端：`torchvision` 官方推理 + `detailNodes` 全链路 79 子模块表

经实测核对本地 `torchvision.models.googlenet(aux_logits=False, init_weights=False, transform_input=True)` 模块树，保留原有 5 项 `stages` 不变，将 `MODELS["googlenet"].detail_nodes` 扩展为如下 79 项（`explain.py` `capture_outputs` 与 `service.py` 通过 `dict.fromkeys` 自动去重收集，不引入新依赖或重算逻辑）：

| 区块 | Submodule 路径 | 节点 Key 命名 | 层定义参数（通道 · 核 · 步长 · 填充） | 输出形状 (`1, C, H, W`) |
| --- | --- | --- | --- | --- |
| **Stem** (5) | `conv1`、`maxpool1`、`conv2`、`conv3`、`maxpool2` | `stem_conv1` .. `stem_maxpool2` | `7×7 s2 p3 (3→64)`、`Pool 3×3 s2`、`1×1 (64→64)`、`3×3 p1 (64→192)`、`Pool 3×3 s2` | `112²` → `56²` → `28×28×192` |
| **Stage 3** (16) | `inception3a.{branch*}` / `inception3a`；`inception3b.{branch*}` / `inception3b` | `3a_*`、`3b_*`（各 8 项：`b1`、`b2_reduce`、`b2_conv`、`b3_reduce`、`b3_conv`、`b4_pool`、`b4_proj`、`concat`） | `3a`: `192→[64 \| 96→128 \| 16→32 \| 32]` = `256`；`3b`: `256→[128 \| 128→192 \| 32→96 \| 64]` = `480` | `28×28×256` → `28×28×480` |
| **Pool 3** (1) | `maxpool3` | `maxpool3` | `MaxPool2d(3, stride=2, ceil_mode=True)` | `14×14×480` |
| **Stage 4** (40) | `inception4a`..`inception4e` 各 8 子模块 | `4a_*` .. `4e_*` | `4a`: `480→[192\|96→208\|16→48\|64]=512`；`4b`: `512→[160\|112→224\|24→64\|64]=512`；`4c`: `512→[128\|128→256\|24→64\|64]=512`；`4d`: `512→[112\|144→288\|32→64\|64]=528`；`4e`: `528→[256\|160→320\|32→128\|128]=832` | `14×14×512` .. `14×14×832` |
| **Pool 4** (1) | `maxpool4` | `maxpool4` | `MaxPool2d(2, stride=2, ceil_mode=True)` | `7×7×832` |
| **Stage 5** (16) | `inception5a`、`inception5b` 各 8 子模块 | `5a_*`、`5b_*` | `5a`: `832→[256\|160→320\|32→128\|128]=832`；`5b`: `832→[384\|192→384\|48→128\|128]=1024` | `7×7×832` → `7×7×1024` |

**真实实现差异透明说明（非隐藏、非掩盖）：**
- **Branch 3（`3×3` vs 原论文 `5×5`）**：`torchvision` 为与 BVLC Caffe 官方预训练权重对齐，在 `branch3[1]` 实际采用 `kernel_size=3, padding=1`（对应 `5×5` 大尺度特征分支的等价轻量替代）；界面节点命名、原理和代码均真实写出 `Conv2d(..., kernel_size=3, padding=1)` 并明确注记「原论文采用 5×5，官方 Caffe/torchvision 权重以 3×3 替代以减少参数」。
- **辅助分类器 `aux1` / `aux2`**：仅训练期从 `inception4a` 与 `inception4d` 输出旁路分叉参与 0.3 加权损失，推理时已裁除；会在 `4a_concat`、`4d_concat` 与 `classify-head` 的「原理」栏作为结构特点简要说明，不虚构未执行的推理节点。

### 2. 前端模块拆分与可读声明式构建（[googlenetExperiment.ts](../../../frontend/src/algorithms/googlenetExperiment.ts)）

为遵循「可读性优先、不堆积在单一大文件」规则，将 GoogLeNet 的声明式规格与文案全部独立在 `frontend/src/algorithms/googlenetExperiment.ts`，仅由 `classificationExperiments.ts` 导入替换 `'googlenet'` 一项：
- **拓扑 Stage 分组（10 个可折叠 Stage）**：
  1. `stem`（**默认折叠**：`conv1 → maxpool1 → conv2 → conv3 → maxpool2`）；
  2. `inception-3a`（**默认展开**：4 分支并行 + `1×1` 瓶颈 + `Concat`，`28×28` 空间细节最直观）；
  3. `inception-3b`（默认折叠）；
  4. 阶段间独立操作节点 `maxpool3`（置于 Stage 外，体现下采样尺度切换点）；
  5. `inception-4a`、`inception-4b`、`inception-4c`、`inception-4d`、`inception-4e`（均默认折叠，可逐块点开或一键全部展开）；
  6. 阶段间独立操作节点 `maxpool4`；
  7. `inception-5a`（默认折叠）、`inception-5b`（**默认展开**：末层语义 `7×7×1024`）；
  8. 下游 `global-pool`（`AdaptiveAvgPool2d((1, 1))` + `Flatten`）→ `classify-head` → 唯一主输出 `predictions`。
- **操作节点复用与零胶水展示**：
  - 全部后端数据读取复用 `operations/backend/classification.ts` 既有的通用投影操作（`deep-micro-from-preprocess`、`deep-micro-unary`、`deep-micro-merge-4` 等，必要时增加 `deep-micro-from-micro` 或让首个 Stem 节点 `conv1` 使用 `deep-micro-from-preprocess` 而后续节点全部由 `in`/`b1..b4` 接入 `featureMapSchema`，不新增冗余后端请求）；
  - 每个 GoogLeNet 操作节点在 `presentationOverrides` 中完整覆盖自己的「原理」（输入输出尺寸、层算子参数、作用说明）和自包含 PyTorch「代码」（真实 `nn.Conv2d` / `nn.BatchNorm2d` / `nn.ReLU` / `nn.MaxPool2d` / `torch.cat` / `nn.AdaptiveAvgPool2d` / `nn.Linear` 定义与前向公式），确保界面完全不出现 `register_forward_hook`、`branch3[1]` 或 `或 ViT` 字样。
- **参数与主次输出映射（移除冗余开关、保持单次会话缓存）**：
  - `googlenetExperiment.ts` 中算法级 `parameters` 仅暴露 `[topKControl, targetClassControl]`（从前端控件栏彻底删除 `includeFeatureMapsControl` 与 `includeGradCamControl`），同时在 `preprocess-224` 节点设置 `parameterOverrides: { modelId: 'googlenet', includeFeatureMaps: true, includeGradCam: true }` 与 `editableParameters: []`：一方面确保右侧「全局控件」不渲染这两项冗余开关、保持其余 8 个模型不变，另一方面 `deep-preprocess-224` 仍读取 `includeFeatureMaps: true` / `includeGradCam: true` 发起推理并始终产出全 79 项特征图与 Grad-CAM；
  - `preprocess-224`「原理」专注说明 `Resize(256) → CenterCrop(224) → ImageNet 均值方差归一化` 输入预处理；
  - `classify-head`「原理」阐释全连接分类与全局 Softmax，并完整说明 `topK`（前端显示前几名候选预测）与 `targetClassIndex`（指定 Grad-CAM 归因目标类别，`-1` 为首选类别，亦可在预测列表点击切换），并在 `predictions` 卡片内堆叠 Grad-CAM（及候选类别对比）与实测设备耗时。

## Risks / Trade-offs

- **全 79 节点热力图生成开销**：相比先前 14 项特征图，79 项特征图（每项 112×112 均值图 + 226×226 拼图）单次请求会多出 OpenCV colormap 与 PNG Base64 编码开销（估算额外 80–200 ms，响应体积约 1.5–2.5 MB）。
  - *缓解*：仅当 `includeFeatureMaps=true` 时才采集与编码；`pythonBackendExecutor` 会话级缓存保证单步运行或全部展开查看任意节点时**只发 1 次请求**；若浏览器实测单次耗时过长，可在后端对同批热力图或缩小拼图缓冲做轻量优化而不削减节点数。
- **全展开态（9 块全展）画布宽度与布局**：全部展开时 DAG 达 ~80+ 个节点、10 个 Stage 分组框，`layoutPipeline` 需保持严格正交路由且不与跳层线或框头重叠。
  - *缓解*：通过 `pipelineCanvas.test.ts` 对 `googlenet` 在默认折叠态、全折叠态、部分折叠态以及**全部展开态（`new Set()`）** 严格运行 `assertOrthogonalAndNonColliding` 断言；同时确保 `PipelineWorkspace` 画布容器横向平滑滚动正常、默认态宽度可控（仅展开 `3a` 与 `5b`）。
