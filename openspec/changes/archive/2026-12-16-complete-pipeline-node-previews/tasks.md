## 1. 后端真实预览数据补齐与类型同步

- [x] 1.1 在 `backend/detection/faster_rcnn.py` 的 `artifacts.preprocess` 中补充 `imageBase64`（基于模型实际输入缩放后的真实图像编码预览，遵循既有 `resize_to_max` 与 `png_base64` 工具，保持现有推理逻辑及 CPU/GPU 设备选择回退不变）。验收：`backend/tests/detection/` 相关测试覆盖并验证返回可解码的非空 PNG Base64 字符串。
- [x] 1.2 在 `backend/classification/explain.py` 的 `feature_maps()` `globalFeature` 返回中补充 24 桶真实激活分布 `activationBins` 及数值边界 `histRange`。验收：在 `backend/tests/classification/` 补充单元测试，校验 CNN 与 ViT 全局向量的分桶长度、非负求和与真实数据相关性，以及 `includeFeatureMaps=false` 仍正确跳过。
- [x] 1.3 运行后端测试基线 `cd backend && uv run pytest` 验证所有测试通过。验收：全部后端测试用例零失败通过；同步更新 `frontend/src/api/classification.ts` 与 `frontend/src/api/detection.ts` 中的 TypeScript 接口声明。

## 2. 算法节点定义、字段绑定与 ImageRenderer 修复

- [x] 2.1 修复 `frontend/src/algorithms/segmentation/colorKmeans.ts` 的 `clusters` 节点预览字段：由低对比度的 `labelsBase64` 切换为伪彩图 `imageBase64`，确保流程图展示清晰可辨认的颜色簇伪彩图。验收：节点 `renderers` 的 `backend-image` 绑定 `pngField: 'imageBase64'`。
- [x] 2.2 修复 `frontend/src/algorithms/segmentation/threshold.ts` 的 `source` 节点：补充 `view('backend-image', { image: 'source' }, { pngField: 'thresholdMapBase64' })`，确保自适应局部阈值模式优先显示热力图、固定与 Otsu 模式无热力图时平滑回退到直方图/方差曲线迷你图。
- [x] 2.3 为 `frontend/src/algorithms/detection/fasterRcnn.ts` 的 `preprocess` 节点补充 `'imageBase64'`，挂载 `backend-image` 渲染器；为 `frontend/src/algorithms/basic/canny.ts` 与 `frontend/src/algorithms/features/index.ts`（`feature-fusion`）中的 `squared`（平方幅值）节点补齐真实开平方量化预览渲染（`view('image', { image: 'squared' }, { sqrt: true })` 与既有像素栅格视图保留完整）。
- [x] 2.4 修复 `frontend/src/renderers/image/ImageRenderer.vue` 第 60 行的字段校验：当 `pngField` 对应值缺失、非字符串或为空字符串 `""` 时不发起 `renderImagePreview`，避免触发 `EMPTY_PNG` 占位导致空白图加载失败或阻断迷你图回退。验收：组件在 `pngField` 为 `""` 时不产生虚假加载状态。

## 3. 迷你数据可视化模型、双端渲染器与 1D 向量比例优化

- [x] 3.1 扩展 `frontend/src/workspace/pipeline/miniPreview.ts` 的 `MiniPreviewModel` 与 `buildMiniPreview()`：
  - 为 `hist` 增加可选 `thresholdPos` 参考线，为 `curve` 增加可选 `markerPos` 标记线；
  - 新增 `ranked-bars`（支持自定义颜色与中文短标签，覆盖深度/传统分类 `predictions`、分割 21 类 `logits`、检测 `cls`/`reg`/`heads` 与策略汇总 `merge`）及 `status`（`tone: 'empty' | 'skipped'` 覆盖合法空结果与显式跳过步骤）；
  - 为全部后端 schema（`classification-traditional-hist`、`classification-global-feature` 含新 `activationBins` 与旧缓存兜底、`classification-predictions`、`detection-artifact`、`detection-output`、`segmentation-artifact`、`segmentation-output`、`matching-summary`、`sift-artifact`）及无 `Mat` 专属分支的 OpenCV 矩阵（如 0 连通域 `stats`、`transform` 等）实现真实数据驱动映射。验收：任意已注册算法就绪产物调用 `buildMiniPreview` 均能得到非 `undefined` 的对应模型或明确状态模型。
- [x] 3.2 同步更新 `frontend/src/workspace/pipeline/PipelineMiniPreview.vue`（SVG 降级视图）与 `frontend/src/workspace/pipeline/PipelineGraph.vue` 中的 `miniToCanvas()`（WebGL 纹理），共同支持 `ranked-bars`、`status` 及 `thresholdPos`/`markerPos`，使 `miniToCanvas` 按目标节点投影面纵横比输出高清晰度画布、避免拉伸模糊；确保全站 CSS 配色与主题风格统一。验收：SVG 降级图与 WebGL 3D 纹理呈现一致的数据图形且无未设样式或违和元素。
- [x] 3.3 调整 `frontend/src/workspace/pipeline/tensorSizing.ts` 中 1D 向量张量（`isVector`）的 `boxDepth`（由 `18` 拓宽至 `52`）及对应 `layoutWidth`，保证 `global-feature`、`predictions` 等向量块的迷你图表与标签清晰可辨认，并保留向量与 2D 空间张量的结构区分。验收：`tensorSizing.test.ts` 中既有单调缩放断言全部保持通过。

## 4. PipelineGraph 纹理回退链与折叠阶段混排拼图

- [x] 4.1 重构 `frontend/src/workspace/pipeline/PipelineGraph.vue` 的节点纹理判定逻辑（抽取共享判定辅助函数供 `nodeTextures` 与 `canvasNodes` 共用）：当 `refs[node.id]` 就绪、且不存在实际已加载图片、且未触发 `mediaErrors[node.id]` 时，**不再因为节点声明了 `backend-image` 而跳过 `buildMiniPreview`**，平滑回退渲染 `miniToCanvas()` 与 `PipelineMiniPreview`。同时保持运行前（无 `refs[node.id]`）仍为未就绪半透明/图标外观，图像真正加载失败时仍显示报错态而不伪装成功。
- [x] 4.2 扩展 `stagePreviewItems()` 与 `buildMosaicCanvas()` 支持 `HTMLImageElement | HTMLCanvasElement` 混合数据源与对应 SVG 降级卡片渲染：当折叠阶段包含非图像结构化代表产物（如传统分类 `classifier`、特征融合 `gray-branch`、滑窗 `sw-descriptor`）时，在 3D 折叠贴片与 SVG 卡片中展示真实迷你图表或 2×2 混排拼图，彻底消除运行后折叠模块透明贴片。

## 5. 单元测试与端到端视觉验收

- [x] 5.1 新增/完善 `frontend/tests/workspace/miniPreview.test.ts` 与相关 `PipelineGraph` 渲染测试：
  - 逐分类构造真实结构化样本覆盖分类（深度/传统、含新 `activationBins` 与缺失回退旧缓存）、检测（Faster R-CNN/YOLOv8n/HOG/Selective Search）、分割（Threshold 三模式/Watershed/KMeans/DeepLab/LR-ASPP）、特征匹配与 OpenCV `squared`/矩阵产物，以及 0 检出空结果、`skipped` 跳过状态和 `mediaErrors` 错态隔离；
  - 增加遍历全 42 个已注册算法的回归测试，验证任意就绪数据节点（无论是否含 PNG）在无图片错误时必有 `HTMLImageElement` 契约或非空 `buildMiniPreview` 模型。
- [x] 5.2 运行全量前端检查与构建：`cd frontend && npx vitest run --maxWorkers=4 && npm run build`，并运行 `cd backend && uv run pytest`。验收：前后端测试全部通过且 Vite 生产构建零报错；更新 `openspec/specs/` 文档与进度状态。
- [x] 5.3 启动前后端本地服务，使用 Playwright 实测典型流程（深度分类 ResNet-18 或 ViT-B/16、传统分类、Faster R-CNN、DeepLabV3、阈值分割与 Canny），分别截取「运行前」与「运行后」流程图画面核验：运行前未就绪节点清晰可见，运行后所有中间/输出节点与折叠阶段贴满真实纹理且无透明盲区、字体清晰、布局无遮挡。
