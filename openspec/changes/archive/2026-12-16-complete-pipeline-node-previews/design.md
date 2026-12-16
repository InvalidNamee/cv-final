## Context

在当前架构中，中央流程图同时支持 WebGL 3D 渲染（`threeScene.ts`）与无 WebGL 环境下的 SVG/HTML 降级渲染（`PipelineGraph.vue`）：
- 运行前与运行后，节点框几何通过 `resolveTensorBoxSize()` 计算。对于深度学习特征层（`geometryKind === 'tensor'`），内部绘制半透明多切片盒体，其右侧可见大面（`rightMat`）在无纹理时固定使用 `fallbackOpacity = 0.68, transparent: true`；而折叠阶段叠加贴片（`plaqueMat`）在无纹理时 `fallbackOpacity = 0`。
- 节点成功产生产物后，`PipelineGraph.vue` 通过 `nodeTextures` 向 `threeScene.ts` 注入纹理：
  1. 若节点配置了 `source === 'actual'` 的 `ImageRenderer`（由 `thumbnail(node)` 匹配）且成功触发了 `<img>` `load` 事件，则取 `loadedImages[node.id]`；
  2. 否则，仅当 `!thumbnail(node.data!)` 时调用 `buildMiniPreview()` 生成 `MiniPreviewModel` 并由 `miniToCanvas()` 栅格化为 `HTMLCanvasElement`。

通过逐一排查 5 个分类全部 42 个已注册算法与前后端代码，识别出四类导致节点/阶段运行后依然纯透明或空白的问题：
1. **后端结构化 JSON 节点无图形化适配器**：`buildMiniPreview()` 在入口即执行 `matrix(artifact)`，对于所有分类（`classification-*`）、检测（`detection-artifact`/`detection-output`）、分割（`segmentation-artifact`/`segmentation-output`）、匹配摘要（`matching-summary`、`sift-artifact`）及部分 OpenCV 空/矩阵节点直接返回 `undefined`。
2. **节点声明了 `backend-image` 但某路径无实际图像时无法回退**：`PipelineGraph.vue` 第 437 行条件 `if (props.refs[node.id] && !thumbnail(node.data!))` 阻止了带有 `backend-image` 的节点在无图场景（如 `threshold` 的 `fixed`/`otsu` 模式、`hog` 在小图上被跳过、`includeFeatureMaps=false` 被跳过）回退到迷你图；且 `ImageRenderer.vue` 第 60 行未判定 `pngField` 为空字符串 `""` 的情况。
3. **少量节点未绑定正确预览字段或后端漏传预览图**：
   - `color_kmeans` 的 `clusters` 节点错误指定 `labelsBase64`（索引 0–15 极低灰度）而非后端与 `operations/backend/segmentation.ts` 均已就绪的 `pseudocolorBase64` / `imageBase64`；
   - `fasterrcnn_resnet50_fpn_v2` 的 `preprocess` 节点在后端未编码输入预处理缩略图 `imageBase64`，前端亦未挂 `backend-image`；
   - 深度分类 `globalFeature` 仅含 4 个标量统计（`l2Norm`/`mean`/`std`/`activeRatio`），缺少分桶分布；
   - `canny` 与 `feature-fusion` 的 `squared`（平方幅值）节点未配置 `image` 渲染器。
4. **折叠阶段拼图只认 `ImageRenderer` 且 1D 向量面宽过窄**：`stagePreviewItems()` 只读取 `thumbnail(node)` 导致非图像代表节点的折叠阶段完全透明；`isVector` 节点 `boxDepth = 18`（投影宽约 `11.5px`）过窄导致直方图与排行条无法辨认。

## Goals / Non-Goals

**Goals:**
- 使全部 42 个算法中的每一个数据节点及折叠阶段在运行成功并产出数据后，于 WebGL 3D 右侧大面及 SVG 降级卡片上均呈现出基于真实计算结果的清晰、不透明（`opacity: 1`）可视化预览，与运行前未就绪状态形成直观对比。
- 对合理产生「有效空结果」（如 0 个角点、0 个连通域、无检测框）或「显式跳过」（如关闭开关、小图跳过 HOG）的节点，显示清晰的文字/徽标状态预览，不伪造图像或假图表。
- 保持真实图像加载失败时显式展示错误状态，不通过回退迷你图掩盖加载失败。
- 兼容从本地缓存恢复的历史运行记录（缺失新后端字段时不报错，降级使用既有真实数值渲染）。

**Non-Goals:**
- 不改动任何算法的计算公式、模型结构、推理精度、参数空间及前后端路由结构。
- 不在前端为纯统计类节点额外请求后端绘制位图（除 Faster R-CNN 预处理图外，全部统计图在前端轻量绘制）。

## Decisions

### 决策 1：前后端分工与最小后端增量

- **后端（Python / FastAPI）**：仅补充两项本就在内存张量中已具备、且不增加推理计算量的数据：
  1. `backend/detection/faster_rcnn.py`：在 `preprocess` 产物中增加 `imageBase64`（使用已有 `explain.resize_to_max` 与 `explain.png_base64` 编码缩放后的原始输入图像及尺寸提示，与 `yolo.py` 预处理预览保持一致）；使用 CPU/GPU 执行规则仍遵循原有设备检测与回退，无需额外后端设备变更。
  2. `backend/classification/explain.py`：在 `feature_maps()` 构造 `globalFeature` 时，根据全局池化或 CLS 向量真实值 `vector` 计算固定 24 桶值域直方图 `activationBins: number[]`（归一化或原始计数均可，统一附带 `histRange: [min, max]`）。全部计算在既有单次前向钩子捕获的张量上完成，复杂度可忽略。
- **前端（Vue 3 + TypeScript）**：其余已有丰富结构化数据的后端节点（如特征图均值、直方图、Top-K 预测、Otsu 方差曲线、RPN/SVM 分数直方图、VOC 21 类语义得分、层次合并策略统计）全部由前端 `buildMiniPreview()` 就地转换为轻量矢量/Canvas 预览，避免膨胀网络响应体积。

### 决策 2：扩展 `MiniPreviewModel` 可视化原语集

保留并微调既有 5 种基础图形，新增 2 种精简原语，由同一套数据结构驱动 WebGL Canvas（`miniToCanvas`）与 SVG 降级组件（`PipelineMiniPreview.vue`）：

1. **复用并增强**：
   - `hist`：`{ kind: 'hist'; bars: readonly number[]; thresholdPos?: number }` —— 增加可选 `thresholdPos`（0–1 位置虚线/竖线），用于 `threshold.source`（fixed 模式标注全局阈值线）与 `sliding_window_hog` `scores`（标注 `scoreThreshold` 判定分界线）。
   - `curve`：`{ kind: 'curve'; points: readonly { x: number; y: number }[]; markerPos?: number }` —— 增加可选 `markerPos`，用于 `threshold.source` Otsu 模式的类间方差曲线与最优阈值标记。
   - `heatmap`、`scatter`、`labels` —— 维持现有数据结构，补充对非 `Mat` 结构（如通用数值二维数组、KMeans 采样散点坐标等）的适配能力。
2. **新增原语**：
   - `ranked-bars`：`{ kind: 'ranked-bars'; items: readonly { label: string; value: number; color?: string }[]; caption?: string }` —— 绘制紧凑水平条形排行（最多 4–5 项），左侧/条上附简短可读标签或色块：
     - 深度与传统图像分类 `predictions`：Top 4 类别中文简称 + 归一化概率条；
     - `deeplab`/`lraspp` `logits`：Top 5 VOC 类别中文名 + 均分概率条，并采用 `VOC_PALETTE` 对应类别着色；
     - `faster_rcnn` `cls`（Top 类别响应）/ `reg`（4 维偏移绝对值概要）；
     - `yolov8n` `heads`（P3/P4/P5 三尺度 `maxScore` 与过阈值锚点数）。
   - `status`：`{ kind: 'status'; tone: 'empty' | 'skipped'; title: string; detail?: string }` —— 绘制带淡淡斜线或徽标的洁净浅底卡片，用于：
     - 0 关键点 / 0 连通域 / 无检测候选等**有效空结果**（`tone: 'empty'`）；
     - 关闭特征图开关或小图跳过 HOG 滑窗等**已跳过步骤**（`tone: 'skipped'`）。
     - 注：`selective_search` 的 `merge` 节点虽无图像，但具有真实的 `candidateTotal`、`strategy` 与参数组，可利用 `ranked-bars` 或结构化摘要卡形式展示「策略参数组 + 真实候选总数」，使其信息密度高于空白卡片。

### 决策 3：统一的图像优先与迷你图回退链（覆盖多模式与错误隔离）

修正 `ImageRenderer.vue` 与 `PipelineGraph.vue` 的配合关系，确保**既不遗漏回退，也不掩盖错误**：
1. **`ImageRenderer.vue`**：在检查 `options?.pngField` 时，同时校验字段值是否为非空字符串（`typeof rawField !== 'string' || rawField.length === 0` 时不发起 `renderImagePreview`）。这样当多模式节点（如 `threshold.source` 在 `fixed`/`otsu` 下无 `thresholdMapBase64`）运行后，不会把空字符串当成待解码图像。
2. **`PipelineGraph.vue` 预览判定 helper**（在 `canvasNodes` 与 `nodeTextures` 共用，避免重复逻辑）：
   - 当 `refs[node.id]` 不存在（**运行前**或已失效）：无纹理，保留语义图标或拓扑示意与既有透明度；
   - 当 `refs[node.id]` 存在且节点已有**实际有效 PNG / 图像**（`ImageRenderer` 已产出可用 `url` 且 `loadedImages[id]` 就绪，且非 `EMPTY_PNG`）：渲染真实图像纹理；
   - 当 `mediaErrors[node.id]` 为真（即真实图像存在但解码/加载失败）：保持错误态提示（SVG 显示错误态，不通过迷你图伪装正常预览）；
   - 当 `refs[node.id]` 存在、未发生图像错误，但当前产物没有实际图像（无 `ImageRenderer`、或虽有 `backend-image` 但 `pngField` 缺失/为空/产物标记为 `skipped`）：自动回退调用 `buildMiniPreview(node.metrics.icon, artifact, inputBounds.value, node.schema)`，并渲染为 `PipelineMiniPreview` / `miniToCanvas()`，在 WebGL 场景以 `opacity: 1` 贴附到 `rightMat`。

### 决策 4：折叠阶段支持 Canvas 混排拼图与自适应分辨率

1. **`stagePreviewItems()` 与 `buildMosaicCanvas()`**：扩展 `stagePreviewItems` 返回每个可预览输出节点对应的 `NodeTextureSource`（优先取已加载的 `HTMLImageElement`，其次取 `miniToCanvas(buildMiniPreview(...))` 生成的 `HTMLCanvasElement`）。`buildMosaicCanvas(sources, faceAspect)` 统一绘制 `CanvasImageSource`（同时兼容 `HTMLImageElement` 与 `HTMLCanvasElement`），单路铺满、多路（2–4 路）拼成 2×2 网格，并在 SVG 降级区同步渲染 `PipelineMiniPreview`。由此消除 `classification` 传统分类 `classifier` 阶段、`detection` `sw-descriptor` 阶段、`feature-fusion` `gray-branch` 阶段等折叠后的纯透明问题。
2. **向量张量比例与自适应 Canvas 分辨率**：
   - 在 `tensorSizing.ts` 中将 `isVector`（`h === 1 && w === 1`）的 `boxDepth` 由 `18` 调整至 `52`（投影面宽约 `33px`，保持窄向量块特征的同时足以清晰辨认条形分布与中文标签；`layoutWidth` 同步放宽相应投影宽度确保不裁剪）。
   - `miniToCanvas(model, faceAspect)` 依据节点计算出的 `faceWidth : boxHeight` 纵横比动态缩放画布像素尺寸（例如基准边 `120px` 按比例得出宽高，取 2× DPR 保证高分屏锐利），避免窄高条或扁平矩阵贴图时发生严重拉伸。

### 决策 5：参数、核心思想与主次产物堆叠遵循工作台约束

- 本次补齐的节点面板纹理属于对应数据节点的「微缩摘要预览」，与下方详情区的「原理（含全部绑定参数说明）」「代码」「可视化（主输出在前、Grad-CAM / 决策路径 / 统计表等辅助产物堆叠跟随）」形成映射：点击任意已贴图的中间/输出节点或折叠阶段，仍在下方展开完整数据与原理。
- 算法核心结构与设计思想（如 Faster R-CNN 两阶段提议与对齐、YOLOv8n 上下行三尺度、DeepLabV3 ASPP 五分支、ResNet/ViT 残差）的拓扑连接与配色保持不变，仅补全关键中继数据节点的真实面显示。

## Risks / Trade-offs

- **旧缓存兼容风险**：浏览器 IndexedDB 中可能保留本次改造前保存的兼容历史结果（缺少新增的 `globalFeature.activationBins` 或 Faster R-CNN `preprocess.imageBase64`）。
  - *缓解措施*：`buildMiniPreview` 对缺失 `activationBins` 的旧 `global-feature` 产物平滑回退为基于既有 `mean`/`std`/`activeRatio`/`l2Norm` 的摘要条/指标预览；Faster R-CNN 缺少 `imageBase64` 的旧 `preprocess` 产物平滑回退为通道均值/标准差与缩放维度迷你视图，确保旧记录不白屏不报错。
- **高分辨率 Canvas 纹理数量增长对 WebGL 显存的影响**：全部中间节点均有 Canvas 纹理后会比之前多创建 5–15 张小尺寸纹理（约 `120×160` px）。
  - *缓解措施*：按算法切换与节点失效时的既有 `textureCache` 清理策略（`syncState` 中对比 `activeSources` 释放废弃纹理），且每张纹理像素量极小，总显存占用控制在数 MB 以内；同时只在 `refs[node.id]` 真正就绪时才分配纹理。
- **测试套件布局阈值适配**：`tensorSizing.test.ts` 与依赖 `boxDepth` 的布局测试可能需要同步校验新的 `isVector` 尺寸逻辑，实施阶段需逐一回归并补充覆盖。
