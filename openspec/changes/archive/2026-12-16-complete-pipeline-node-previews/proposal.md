## Why

目前工作台流程图（`PipelineGraph.vue` 与 `threeScene.ts`）中存在大量中间数据节点、部分输出节点以及代表产物为非图像数据的折叠阶段卡片，在**运行前与运行后都表现为相同的半透明或素色无纹理块**，用户无法从架构图直观判断这些节点是否已有真实计算结果、计算出了什么分布或状态：

1. **后端结构化 JSON 产物缺少迷你预览**：`miniPreview.ts` 的 `buildMiniPreview()` 仅能读取 OpenCV `Mat` 对象，导致图像分类（9 个算法）、目标检测（4 个算法）、图像分割（5 个算法）以及匹配统计节点中的所有结构化 JSON 中间产物返回 `undefined`，在 WebGL 3D 表面（`geometryKind === 'tensor'` 时 `fallbackOpacity = 0.68`）始终保持半透明空块。
2. **部分图像/矩阵中间节点未配置或未接入预览**：例如 `canny` 与 `feature-fusion` 的 `squared` 节点、`fasterrcnn_resnet50_fpn_v2` 的 `preprocess` 节点、`color_kmeans` 的 `clusters` 节点（误绑定原始低对比度标签 `labelsBase64` 而非伪彩 `imageBase64`）、以及 `threshold` 的 `source` 节点（未接入自适应局部阈值热力图 `thresholdMapBase64`，且在无图模式下缺少迷你图表回退）。
3. **纹理回退链与折叠拼图断层**：`PipelineGraph.vue` 对带有 `backend-image` 渲染器的节点会禁止回退到 `buildMiniPreview()`，当某些运行分支（如跳过状态、固定/Otsu 阈值无图模式）不产生物理 PNG 或返回空字符串时，`ImageRenderer.vue` 会产生空白；同时折叠阶段 `stagePreviewItems()` 只收集 `ImageRenderer` 缩略图，忽略非图像节点的迷你可视化，导致折叠卡片贴片 `opacity = 0` 完全透明。
4. **1D 向量张量可视面过窄**：深度分类的 `global-feature` 与 `predictions` 等 `1×1` 向量张量在 `tensorSizing.ts` 中 `boxDepth = 18`（投影宽仅约 `11.5px`），即便贴上纹理也难以辨认。

## What Changes

本次变更全面补齐全部 5 个实验分类、42 个已注册算法中所有中间与输出数据节点及折叠阶段在**运行后**的流程图面可视化预览，同时保持运行前与运行后的视觉状态清晰可分：

1. **后端补齐两项缺失的真实预览数据（零额外推理开销）**：
   - **目标检测（Faster R-CNN）**：`backend/detection/faster_rcnn.py` 在 `artifacts.preprocess` 中编码并返回 `imageBase64`（缩放后的真实输入标准化前预览图，与 YOLOv8n 保持对齐）。
   - **深度学习图像分类**：`backend/classification/explain.py` 在 `featureMaps.globalFeature` 中计算并返回真实 24 桶激活直方图 `activationBins`（以及数值边界 `histRange`），供前端渲染全局语义向量的真实分布，不改变模型推理路径。
2. **前端算法定义与图像预览修复**：
   - 修复 `color_kmeans` 的 `clusters` 节点 `pngField` 从 `labelsBase64` 切换为伪彩图 `imageBase64`。
   - 修复 `threshold` 的 `source` 节点接入 `backend-image`（`pngField: 'thresholdMapBase64'`），并在固定/Otsu 无热力图模式下通过回退链展示直方图与阈值线/Otsu 类间方差曲线迷你图。
   - 为 `fasterrcnn_resnet50_fpn_v2` 的 `preprocess` 节点接入 `backend-image` 预览。
   - 为 `canny` 与 `feature-fusion` 的 `squared`（平方幅值）节点补齐真实图像预览渲染（开平方量化预览）。
   - 修复 `ImageRenderer.vue` 对 `pngField` 为空字符串 `""` 的判空处理，避免触发空白 PNG 占位。
3. **前端流程图迷你预览引擎与 3D/SVG 双端渲染升级**：
   - 扩展 `buildMiniPreview()` 与 `MiniPreviewModel` 原语，全面支持图像分类（传统直方图、深度全局特征分桶、双语 Top-K 预测概率条）、目标检测（SVM 判别分数直方图与阈值线、分类/回归分支、YOLO 三尺度预测统计、选择性搜索合并策略）、图像分割（阈值来源直方图/Otsu 曲线、21 类语义得分排行）、OpenCV 通用矩阵与坐标兜底、以及合法空结果 / 显式跳过状态卡片。
   - 保持 `PipelineMiniPreview.vue`（SVG 降级）与 `PipelineGraph.vue` `miniToCanvas()`（WebGL 纹理）共享同一模型并按目标面纵横比自适应输出清晰纹理，取消 `PipelineGraph.vue` 中「只要声明了 `backend-image` 就阻断迷你图回退」的限制。
   - 升级折叠阶段 `stagePreviewItems()` 与 `buildMosaicCanvas()`，支持混排真实图像与迷你数据 Canvas（单图或 2×2 拼图），消除非图像代表产物折叠块运行后透明问题。
   - 适度拓宽 `tensorSizing.ts` 中 1D 向量张量（`h === 1 && w === 1`）的 `boxDepth`，让向量直方图/预测概率条清晰可读。

### 范围内（In Scope）

- 覆盖全部 5 个分类（基础图像处理、特征提取与匹配、图像分类、目标检测、图像分割）、42 个已注册算法的全部数据节点及折叠阶段运行后流程图面纹理。
- 明确区分**运行前**（未就绪半透明/素色及语义图标/拓扑示意）与**运行后**（不透明 `opacity: 1` 真实数据预览、合法空结果或显式跳过卡片），确保加载失败时仍报告真实错误而非伪装成功。
- WebGL 3D 场景与无 WebGL 降级 SVG 视图双端一致性更新与对应单测、构建和 E2E 视觉验收。

### 范围外（Out of Scope）

- 不修改任何视觉算法的数值计算逻辑、模型结构、超参数或权重。
- 不绘制脱离实际计算结果的装饰性假图像、模拟图表或虚构数据（旧本地缓存缺少新增字段时仅退化展示既有真实摘要统计或明确状态）。
- 不新增独立的结果对比面板、运行历史列表或回放功能。

## Capabilities

### New Capabilities

- 无（在现有能力中通过规格增量补全完整节点与模块预览行为）。

### Modified Capabilities

- `pipeline-workbench`: 新增「运行后全部中间与输出数据节点呈现真实纹理预览」要求，并修订「用语义图标识别无图像预览的中间产物」与「折叠模块双态缩略图」要求，以覆盖所有非图像后端 JSON 产物、条件性无图节点回退、合法空结果/跳过表达以及混排折叠阶段缩略图。
- `image-classification`: 修订「返回分阶段中间特征图摘要」要求，补充 `globalFeature` 返回真实全局特征向量的分桶激活分布 `activationBins`。
- `object-detection-lab`: 修订「两阶段与单阶段检测对照」要求，补充 Faster R-CNN 预处理产物返回真实缩放预处理图像预览以与 YOLOv8n 对齐。

## Impact

- **后端**：`backend/classification/explain.py`、`backend/detection/faster_rcnn.py` 及对应分类/检测单元测试。
- **前端数据结构与 API 类型**：`frontend/src/api/classification.ts`、`frontend/src/api/detection.ts`（以及对应测试 mock/contract）。
- **前端算法与渲染器**：`frontend/src/algorithms/segmentation/colorKmeans.ts`、`frontend/src/algorithms/segmentation/threshold.ts`、`frontend/src/algorithms/detection/fasterRcnn.ts`、`frontend/src/algorithms/basic/canny.ts`、`frontend/src/algorithms/features/index.ts`、`frontend/src/renderers/image/ImageRenderer.vue`。
- **前端流程图核心管线**：`frontend/src/workspace/pipeline/miniPreview.ts`、`frontend/src/workspace/pipeline/PipelineMiniPreview.vue`、`frontend/src/workspace/pipeline/PipelineGraph.vue`、`frontend/src/workspace/pipeline/tensorSizing.ts`。
- **测试体系**：`frontend/tests/` 下 `miniPreview` 覆盖全分类与边界测试、全 42 个算法回归校验、`backend/tests/`、以及 Playwright 端到端界面截图核验。
