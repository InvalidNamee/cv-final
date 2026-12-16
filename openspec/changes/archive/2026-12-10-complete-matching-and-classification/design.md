# Design

## Context

动机、范围与退役项见 [proposal.md](./proposal.md) 及 [平台目标分类规划](../../../docs/platform-algorithms.md)。当前代码基线为：
- 前端已有 `basic`（14 项）与 `features`（7 项）工作台（全部使用 OpenCV.js WASM 浏览器 CPU）、阶段折叠/双态缩略图以及 `/experiments/classic`（与基础/特征完全重复）；
- 后端 [backend/main.py](../../../backend/main.py) 同时挂载了旧的 `processing.router`（`/api/process` + `backend/algorithms.py`）和按子包新建的 [backend/classification/](../../../backend/classification/router.py)（已支持 `resnet18`、`mobilenet_v3_large`、`vit_b_16` 的 `GET /api/classify/models` 与 `POST /api/classify`）。

### 前后端分工与算法库边界
- **前后端分工**：单图可拆步基础与局部特征实验继续在前端 `opencv-wasm`（浏览器 CPU）执行；双图特征匹配拼接与图像分类注册为后端执行器 `python-backend`（`pythonBackendExecutor`）接入同一套前端 `RuntimeRegistry` / `ExecutorRegistration` / `PipelineWorkspace` 管线框架，由本地 Python 服务计算并返回结构化结果与 Base64 PNG，前端统一复用流程编排、参数控件、素材缓存、阶段折叠与多视图详情面板。
- **算法库边界**：双图匹配拼接与传统图像特征调用 OpenCV（`cv.SIFT_create`、`cv.ORB_create`、`cv.BFMatcher`、`cv.findHomography`、`cv.warpPerspective`、`cv.HOGDescriptor` 等）；传统分类器调用 `scikit-learn`（`KMeans`、`SVC`/`LinearSVC`、`DecisionTreeClassifier`）与 `joblib`；深度分类网络全部调用 `PyTorch` / `torchvision.models`，不手写底层算子或网络结构。
- **设备选择与验收边界**：传统与匹配拼接固定在 CPU 运行；深度分类网络按 `cuda → mps → cpu` 自动探测（关闭 MPS 隐式 CPU 回退）并在真实发生兼容错误时完整重跑回退，仅将实际完成本次计算的设备写入响应 `backend`。CPU 与 MPS 需分别实机验证；CUDA 验收需在 NVIDIA 主机完成后才标通过。

## Goals / Non-Goals

**Goals:**
- 彻底移除前端「经典实验」独立分类、路由与后端 `/api/process` 冗余代码，且保证已有浏览器缓存与算法定义迁移零报错。
- 在 `backend/matching/` 与前端特征页补齐双图特征匹配、RANSAC 单应性估计与透视拼接融合。
- 在 `backend/classification/` 补齐 3 个传统非神经网络分类器与 3 个经典 CNN（`alexnet`、`vgg16`、`googlenet`），并在前端新增 `/experiments/classification` 三路线工作台。

**Non-Goals:**
- 不新增独立于工作台之外的双图比对历史系统；不引入在线用户数据集训练或模型微调；不实现图像分割、目标检测、人脸识别与目标跟踪（留待后续变更）。

## Decisions

### 1. 彻底移除「经典实验」与后端 `/api/process` 的迁移方案

- **前端迁移**：
  - 将 `classicExperiments.ts` 中的 `gaussian`、`histogram-equalization`、`preset-convolution` 迁入 [basicExperiments.ts](../../../frontend/src/algorithms/basicExperiments.ts)（[canny.ts](../../../frontend/src/algorithms/edge-detection/canny.ts) 本就独立文件）；将 `fast-corners` 迁入 [featureExperiments.ts](../../../frontend/src/algorithms/featureExperiments.ts)；
  - 删除 `frontend/src/categories/classic.ts`、`frontend/src/algorithms/classicExperiments.ts` 与 `frontend/src/pages/ClassicPage.vue`；
  - 从 [router.ts](../../../frontend/src/app/router.ts) 移除 `/experiments/classic`（命中通配 404 路由 [NotFoundPage.vue](../../../frontend/src/pages/NotFoundPage.vue)）；同步更新 [pipelineRegistry.ts](../../../frontend/src/app/pipelineRegistry.ts)、[HomePage.vue](../../../frontend/src/pages/HomePage.vue)、[AboutPage.vue](../../../frontend/src/pages/AboutPage.vue)（更新首页引导与关于页说明，不再保留「经典实验」）。
  - **缓存平滑处理**：现有 IndexedDB 中若存在旧 `edge-detection` 分类指针，工作区初始化与缓存清理时按不存在的分类直接忽略或由清理逻辑安全跳过，不影响 `basic-image-processing` 与 `feature-extraction` 的素材与状态恢复。
- **后端清理**：
  - 删除 `backend/algorithms.py` 及 `backend/tests/test_algorithms.py`；从 `backend/processing.py` 移除 `process_upload` 和 `@router.post("/api/process")` 路由（保留 `read_image_form`、`parse_upload`、`decode_image` 公共工具供 `classification` 与 `matching` 复用，并补充双图表单读取函数）；更新 `backend/main.py` 仅保留 `/api/health`、`classification_router` 与 `matching_router`。

### 2. 双图特征匹配与拼接设计（`backend/matching/` + 前端第 4 小类）

- **子包结构**：
  - `backend/matching/{__init__.py, service.py, router.py}`
  - `backend/samples/matching/{manifest.json, ...}`：准备至少 2 组确定性双视角重叠演示图像（如合成透视/平移旋转重叠纹理图或清晰 CC0 双视角图像对，确保离线 SIFT/ORB 必然有充足高质量匹配点）
  - `backend/tests/matching/{test_service.py, test_api.py}`
- **接口契约**：
  - `GET /api/matching/samples`：返回内置双图样例清单与预览元信息（也可提供单张样例读取或内联缩略图）。
  - `POST /api/matching/sift`：接收单图 multipart 表单（复用 `read_image_form` / `parse_upload` / `decode_image`，`<= 10 MiB`、`<= 4096px`）与 `params`（JSON：`nfeatures`: `50..1000` 默认 `200`，`nOctaveLayers`: `2..5` 默认 `3`，`contrastThreshold`: `0.01..0.12` 默认 `0.04`，`edgeThreshold`: `3..20` 默认 `10`，`sigma`: `0.8..2.4` 默认 `1.6`）。调用 `cv.SIFT_create(...)` 与首组多尺度高斯模糊 / DoG 差分预览，返回 `grayImageBase64`、`gaussianPyramidImageBase64`、`dogPyramidImageBase64`、`keypointsRichImageBase64`（`cv.DRAW_MATCHES_FLAGS_DRAW_RICH_KEYPOINTS` 显示尺度圆与主方向箭头）、`keypointCount`、`keypoints` 前排列表（`x`, `y`, `size`, `angle`, `response`, `octave`）、`descriptorShape`（`[N, 128]`）、`descriptorsPreview`（采样描述子矩阵与 L2 范数/均值/标准差统计）、`backend: "cpu"` 与 `timingMs`。
  - `POST /api/matching/match`：multipart 接收 `imageA`、`imageB`、`params`（JSON：`detector`: `"sift"|"orb"` 默认 `"sift"`，`ratioThreshold`: `0.5..0.95` 默认 `0.75`，`ransacThreshold`: `1.0..10.0` 默认 `4.0`，`maxMatches`: `10..200` 默认 `60`）。返回 `keypointsA` / `keypointsB`（数量与标注预览 PNG）、`rawMatchCount`、`goodMatchCount`、`inlierCount`、`inlierRatio`、`rawMatchesImageBase64`（粗匹配抽样连线）、`inliersImageBase64`（RANSAC 绿线内点/灰点外点对照）、`homography`（3×3 浮点矩阵）、`backend: "cpu"` 与 `timingMs`。
  - `POST /api/matching/stitch`：接收上述相同表单加 `blendMode`: `"feather"|"average"`（默认 `"feather"`），额外返回 `warpedBImageBase64`、`stitchedImageBase64`、`stitchedSize: { width, height }`。
- **安全与边界处理**：
  - 扩展 `processing.py` 增加 `read_pair_form` / `parse_pair_upload`（整包上限 `2 * 10 MiB + 64 KiB`，单图仍然严格检查 `<= 10 MiB`、宽高 `<= 4096px`）。
  - 有效匹配少于 4 对或 `cv.findHomography` 返回 `None` / 奇异矩阵时返回 HTTP 422（含可读 `detail`）。
  - 透视投影前先计算 `imageA` 与变换后 `imageB` 四角点的外接矩形 `(minX, minY, maxX, maxY)`；若全景宽高任一边超过 `4096px`，立即拒绝分配画布并返回 HTTP 422「透视投影超出最大画布限制（4096 像素）」。
  - `feather` 融合通过 `cv.distanceTransform` 计算两图有效区域距边界的距离权重实现平滑渐变拼接，消除生硬接缝。
- **前端接入策略（统一按真实算法步骤拆分为多节点 DAG 管线接入 `PipelineWorkspace`）**：
  - [feature.ts](../../../frontend/src/categories/feature.ts) 更名为「特征提取与匹配」；清理此前另起炉灶的旁路文件（`remote-workbench.css`、`inputPreview.ts`、`MatchingWorkspace.vue`、`ClassificationWorkspace.vue`、`ClassificationResults.vue`、`MatchingWorkspace.test.ts`、`ClassificationWorkspace.test.ts` 及 `<slot name="remote">`）。
  - **多执行器与会话级后端缓存机制**：在 `frontend/src/executors/backend/` 新增 `pythonBackendExecutor`（`id: 'python-backend'`，`label: '本地后端'`）并列注册进 [pipelineRegistry.ts](../../../frontend/src/app/pipelineRegistry.ts)；扩展 `Algorithm`（可选 `executorId?: string`）与 `resolvePipelineSession` 按算法选用执行器，运行后在 `WorkspaceToolbar` 动态回显实际后端与设备（如 `本地后端 · CPU` / `本地后端 · MPS`）。`pythonBackendExecutor` 内置**会话级单次请求缓存**（以 `(algorithmId, 输入图像/双图内容标识, 全量运行参数快照)` 为键并绑定 `AbortSignal`），单步或全量运行下同一输入与参数只发 **1 次** HTTP 请求。
  - **标准特征提取与双图拆步 DAG（`frontend/src/algorithms/siftExperiment.ts`、`matchingExperiments.ts` + `operations/backend/matching.ts`）**：
    - `sift`（归属第 1 小类「角点与局部特征」，与 `harris`、`fast-corners`、`orb` 并列）：因前端 OpenCV.js WASM 不含 SIFT，挂载于 `pythonBackendExecutor` 并拆为 4 步 DAG：`sift-grayscale`（灰度化）→ `sift-scale-space`（高斯与 DoG 尺度空间，原理闭合 `sigma`、`nOctaveLayers`）→ `sift-keypoints`（极值筛选、亚像素精修与主方向分配，展示 Rich Keypoints 与关键点表，原理闭合 `contrastThreshold`、`edgeThreshold`、`nfeatures`）→ `sift-descriptors`（唯一主输出：128 维梯度方向描述子热力图与 L2 统计）；
    - `feature-match`（第 4 小类，3 步）：`detect-keypoints`（参数 `detector` → `keypoints`）→ `ratio-match`（参数 `ratioThreshold` → `rawMatches` 粗匹配连线图与计数）→ `estimate-homography`（参数 `ransacThreshold`、`maxMatches` → `inliers` 唯一主输出，内部直接堆叠 RANSAC 内外点对照图、内点率统计与 **3×3 单应性矩阵表**，不额外裂变为独立主输出节点）；
    - `feature-stitch`（第 4 小类，5 步 · 2 个 Stage）：可折叠 `Stage 1`「特征匹配与几何估计」（包含上述 3 步并默认展开，支持折叠占位卡点击「展开」）→ `Stage 2`「透视变换与融合」：`perspective-warp` → `blend-panorama`（参数 `blendMode` → `panorama` 主输出图）；
    - 对上述 SIFT、匹配与拼接全部步骤对标 GoogLeNet 示范粒度升级：每步提供「原理」「代码」「可视化」三栏，消除 `# 或 cv.ORB_create()` 等歧义注释改为清晰分支定义并附 KaTeX 公式，全部 10 项可调参数均在右侧「全局控件」渲染行内 `description` 且在对应步骤「原理」栏阐释作用与权衡。
  - **框架组件与视觉统一**：`useSampleStore` + `MediaPickerDialog` 支持双图 `mediaInputs`、后端动态 `demoPairs` 及无记忆自动加载首对样例；`BackendPng.vue`、`ImageRenderer.vue` 与 `renderers/matching/` 全面复用 `.wb-table` / `workbench.css` 卡片与列表类，禁用裸 HTML 标签；`AlgorithmSidebar` 仅在阻塞（`待准备`/`缺依赖`）时显示胶囊徽章，不展示「就绪」或「需换素材」。

### 3. 图像分类后端扩展：3 经典 CNN + 3 传统非神经网络分类器

#### 3.1 新增 3 个经典 CNN（已在当前 `torchvision 0.24.1` 实测）
在 [backend/classification/registry.py](../../../backend/classification/registry.py) 增加可选 `model_kwargs: dict[str, object] | None = None`（供 `googlenet` 构造时传入 `{"aux_logits": False, "init_weights": False, "transform_input": True}` 以复用 torchvision 的推理输入转换，加载核验后的官方权重时仅去掉辅助头参数），注册条目如下：

| `algorithm` | 名称 | 参数量 | 5 阶段 Hook 层（浅到深） | Grad-CAM 目标层 | 全局特征层 |
| --- | --- | --- | --- | --- | --- |
| `alexnet` | AlexNet | `61,100,840` | `features.0` `(64,55,55)` → `features.3` `(192,27,27)` → `features.6` `(384,13,13)` → `features.8` `(256,13,13)` → `features.10` `(256,13,13)` | `features.10` | `avgpool`（展平 9216 维） |
| `vgg16` | VGG-16 | `138,357,544` | `features.4` `(64,112,112)` → `features.9` `(128,56,56)` → `features.16` `(256,28,28)` → `features.23` `(512,14,14)` → `features.28` `(512,14,14)` | `features.28` | `avgpool`（展平 25088 维） |
| `googlenet` | GoogLeNet | `6,624,904` | `conv1` `(64,112,112)` → `inception3b` `(480,28,28)` → `inception4c` `(512,14,14)` → `inception4e` `(832,14,14)` → `inception5b` `(1024,7,7)` | `inception5b` | `avgpool`（1024 维） |

- `prepare_models.py` 增加 `--models default`（默认采用现有三模型 `resnet18,mobilenet_v3_large,vit_b_16`）与 `--models all`（含约 528 MB 的 `vgg16`），下载后固化全部真实 64 位 SHA-256。

### 3.3 深度模型微结构 Submodule Hook 扩展（`featureMaps.detailNodes`）

为向前端可视化各网络**完整架构每一层级/核心模块**而不破坏既有 `featureMaps.stages` 契约，在 `backend/classification/schemas.py` 与 `deep.py` 为 `featureMaps` 扩展 `detailNodes: dict[str, DetailNodeArtifact]`（其余算子与张量运算均直接调用 PyTorch / torchvision）：
- 每个 `DetailNodeArtifact` 包含：`nodeKey`、`moduleName`、`outputShape`、`mean`、`std`、`activationRatio`（或均值热力图与 Top-4 通道拼图 `heatmapBase64` / `channelGridBase64`），空间特征图沿用 `Stage` 相同的归一化热力图渲染（ViT Token 序列重排为 $14 \times 14$ 空间网格，保留 CLS 分离与统计）。
- **6 个模型全架构子模块 Hook 清单**（按架构实际命名空间注册并在 `finally` 中安全释放）：
  1. `googlenet`（已在 `refine-googlenet-inception-v1` 完成并归档，保持 **79 项**不变）：Stem 5 层 + 9 个 Inception 块 (`3a`–`5b`) 各 8 项 + `maxpool3`/`maxpool4`。
  2. `alexnet`（**8 项**，全卷积与池化主干）：`conv1` (`features.0`)、`pool1` (`features.2`)、`conv2` (`features.3`)、`pool2` (`features.5`)、`conv3` (`features.6`)、`conv4` (`features.8`)、`conv5` (`features.10`)、`pool5` (`features.12`)。
  3. `vgg16`（**18 项**，Block 1–5 全部 13 个 Conv + 5 个 MaxPool）：Block 1 (`features.0,2,4`)、Block 2 (`features.5,7,9`)、Block 3 (`features.10,12,14,16`)、Block 4 (`features.17,19,21,23`)、Block 5 (`features.24,26,28,30`)。
  4. `resnet18`（**29 项**，Stem 2 层 + 全部 8 个 BasicBlock）：`stem_conv1` (`bn1`)、`stem_maxpool` (`maxpool`)，以及 `layer1.0`～`layer4.1` 共 8 个残差块（每块捕获 `bn1`、`bn2` 纯残差 $F(x)$、`layer{i}.{j}` 块合流输出 $\mathrm{ReLU}(F(x)+\mathrm{shortcut})$，对 `layer2.0`、`layer3.0`、`layer4.0` 额外捕获 `downsample` $1\times 1, s=2$ 投影捷径；不直接 hook 复用实例 `BasicBlock.relu` 以避免单块两次触发覆盖）。
  5. `mobilenet_v3_large`（**69 项**，Stem + 全部 15 个 InvertedResidual + 末层 1×1 投影）：`stem` (`features.0`)、`features.1`～`features.15` 共 15 个倒残差块各自的真实子层（无 Expand 仅 `dwconv`/`project`/`out`，其余完整捕获 `expand`、`dwconv`、含 `squeeze-excitation` 的 8 块补充 `se`、`project` 与块输出 `out`）以及 `last_conv` (`features.16`)。
  6. `vit_b_16`（**61 项**，Patch 投影 + 全部 12 个 EncoderBlock）：`conv_proj`（$16\times 16$ Patch 线性投影），以及 `encoder.layers.encoder_layer_0`～`encoder_layer_11` 每块 5 项：`ln_1`、`self_attention`（Hook 自动解包 `output[0]`）、`ln_2`、`mlp` 与 `encoder_layer_i`（Add2 块输出）。

#### 3.2 新增 3 个传统非神经网络分类器（OpenCV + `scikit-learn`，免 PyTorch 可运行）
- **依赖**：在 [backend/pyproject.toml](../../../backend/pyproject.toml) 的基础 `dependencies` 增加 `scikit-learn`（含 `joblib`），使传统分类方法无需安装 CUDA/PyTorch 也可在 CPU 独立工作。
- **Imagenette-320 离线训练集与构建脚本（`backend/classification/prepare_traditional.py`）**：
  - 使用 Python 标准库（`urllib.request`、`hashlib`、`tarfile`）+ OpenCV + `scikit-learn` + `joblib`（不依赖 PyTorch）下载并校验 **Imagenette-320**（`https://s3.amazonaws.com/fast-ai-imageclas/imagenette2-320.tgz`，MD5 `3df6f0d01a2c9592104656642f5e78a3`）至未纳入版本控制的缓存目录 `backend/.cache/datasets/imagenette2-320/`（支持 `--cache-dir` 或 `--dataset-dir <path>` 覆盖，便于复用本地已下载数据集或离线单测）。
  - 使用固定随机种子在 `train/` 分割上拟合（支持 `--max-per-class` 限制每类样本数用于快速迭代，默认全量训练集）并在 `val/` 分割上评估验证集准确率 `valAccuracy`。10 个 Imagenette WNID 直接对齐现有 [imagenet1k_labels_zh.json](../../../backend/classification/assets/imagenet1k_labels_zh.json) 索引：`n01440764`（0 丁鲷 / `tench`）、`n02102040`（217 英国史宾格犬 / `English springer`）、`n02979186`（482 卡带播放器 / `cassette player`）、`n03000684`（491 链锯 / `chain saw`）、`n03028079`（497 教堂 / `church`）、`n03394916`（566 圆号 / `French horn`）、`n03417042`（569 垃圾车 / `garbage truck`）、`n03425413`（571 汽油泵 / `gas pump`）、`n03445777`（574 高尔夫球 / `golf ball`）、`n03888257`（701 降落伞 / `parachute`）。
  - 按以下流程将拟合后的分类器序列化为 `CV_MODEL_DIR/traditional/`（默认 `backend/models/traditional/`）下的 `bow_svm.joblib`、`hog_svm.joblib`、`lbp_color_tree.joblib` 及 `manifest.json`（记录 SHA-256、数据集元信息、`valAccuracy` 与与 ImageNet-1K 对齐的 10 类中英映射表）：
    1. `bow_svm`：OpenCV `cv.SIFT_create()` 密集/关键点描述子 → `MiniBatchKMeans(n_clusters=64)` 视觉词典 → L2 归一化词频直方图 → `LinearSVC` + 校准概率；产物含 **128×128 标准化预处理图 `resizedImageBase64`**、关键点叠加图 + 64 维视觉词频直方图。
    2. `hog_svm`：128×128 重采样下灰度化 + `cv.HOGDescriptor`（固定细胞/块参数）→ `StandardScaler` + `CalibratedClassifierCV(SVC(), ensemble=False)`（消除 `scikit-learn 1.9+` 弃用告警）；产物含 **128×128 标准化图 `resizedImageBase64`、灰度图 `grayImageBase64`**、分块梯度方向能量图与特征均值/范数统计。
    3. `lbp_color_tree`：128×128 标准化 + 统一纹理编码（3×3 邻域 8 位向量化 NumPy 实现均匀/基本 LBP 直方图，调用 OpenCV/NumPy 基础阵元）+ HSV 颜色直方图（`cv.calcHist`）拼接 → `DecisionTreeClassifier(max_depth=6)`；产物含 **`resizedImageBase64`**、LBP 纹理编码伪彩图 PNG、颜色/纹理直方图数组及命中叶节点的文字决策路径 `decisionPath`。
  - 在 `backend/samples/classification/` 补充 2–3 张涵盖 Imagenette 类别的清晰 CC0 / 公有领域演示样例并写入 `manifest.json`，便于在同一张图上横向对比传统方法、经典 CNN 与现代深度网络。
- **统一接口集成**：
  - `GET /api/classify/models` 在每个条目补充 `paradigm: "traditional" | "deep"`、`group: "traditional" | "classic-cnn" | "modern"`、`labelSpace: "imagenette-10" | "imagenet-1k"` 与可选 `classes`；传统方法不依赖 `classification` PyTorch extra，其 `weightReady` 直接校验本地 `.joblib` 与 `manifest.json` SHA-256。
  - `POST /api/classify` 对传统方法强制 `backend = "cpu"`，返回 `predictions`（含 `classIndex`、`label`、`labelZh`、`logit`（此处为决策函数值/叶比例）与 `score`）、`traditionalArtifacts`、`featureMaps: null`、`gradCam: null`；对深度模型补充 `traditionalArtifacts: null`。

### 4. 前端图像分类实验台设计（`/experiments/classification`，对标 GoogLeNet 全架构粒度重构）

- 新增路由 `{ path: '/experiments/classification', name: 'classification', ... }`（`meta.title: '图像分类'`、`meta.experiment`），在 [ClassificationPage.vue](../../../frontend/src/pages/ClassificationPage.vue) 直接挂载 `<PipelineWorkspace :registry="pipelineRegistry" category-id="image-classification" ... />`，复用统一三栏布局与 `workbench.css`。
- **目录、简洁侧栏、控件精简与行内说明**：
  - `frontend/src/api/classification.ts` 与 `frontend/src/api/matching.ts` 作为强类型 HTTP 客户端（解析 `{ detail }` 与 503 准备指令）；`frontend/src/categories/classification.ts` 定义 `image-classification`（3 组 9 项）；
  - `AlgorithmSidebar.vue`（与窄屏左 `Drawer`）仅在模型存在实际阻塞（`待准备` / `缺依赖`）时显示状态胶囊徽章，**绝不渲染「就绪」徽章或「需换素材」提示**；
  - 对标 GoogLeNet 模板，**所有 6 个深度分类模型统一移除 `生成特征图 (includeFeatureMaps)` 与 `生成 Grad-CAM (includeGradCam)` 切换开关**（通过 `preprocess-224` 上的 `parameterOverrides` 默认始终设为 `true`，保持后端协议向后兼容），右侧「全局控件」仅保留 `候选类别数 (topK)` 与 `Grad-CAM 目标类别 (targetClassIndex)`，并在所有控件下方统一渲染 `ParameterSpec.description` 说明文字；
  - 修复 `PipelineGraph.vue` 中已折叠 Stage 占位卡片的交互问题，确保 `[data-stage-expand]` 点击事件稳定触发 `toggleStage` 展开子图且不与节点选中冲突。
- **「原理 / 代码 / 可视化」三栏步骤详情与自包含可读性规范**：
  - 所有单步（传统、深度、单图 SIFT、双图匹配拼接）在 `StepDetailPanel.vue` 与 `StepExplanation.vue` 下按明确的三分区标题呈现：**① 原理**（机制、卷积核/步长/填充/通道变化、KaTeX 公式、所调参数作用，支持分段换行）、**② 代码**（Python 语法高亮 `highlight.js` + 完整自包含层定义/OpenCV/scikit-learn 代码）、**③ 可视化**（真实产物渲染器）。
  - **严格禁止**在前端「原理」「代码」中出现 `register_forward_hook` / `activations[0]`、不透明数组下标（如 `features[24]`、`block[0]`、`layer4[0]`、`branch3[1]`）或跨模型歧义文案（如 `CNN 或 ViT`、`# 或 encoder.ln(x)[:, 0]`）。
- **模块化全架构分类 DAG（3 个传统方法 + 6 个深度模型全架构多 Stage 展开/折叠）**：
  - 保留已归档 `googlenetExperiment.ts`（79 节点、Stem + 9 块 Inception）为模板，按模型拆分 `frontend/src/algorithms/classification/{alexnet,vgg16,resnet18,mobilenetV3,vit}.ts`，与 `classificationExperiments.ts`（`bow_svm`、`hog_svm`、`lbp_color_tree`）共同构成 9 个 `Algorithm`：
    1. **传统方法（3 项，全自包含 OpenCV / scikit-learn 代码 + 公式与分段原理）**：
       - `bow_svm`（4 步）：`resize-128` → `extract-sift`（明确 `cv.SIFT_create(nfeatures=128)`）→ `encode-bow`（明确 `MiniBatchKMeans(n_clusters=64)` + L2 归一化）→ `svm-classify`（`LinearSVC` + softmax 校准与 `topK`）；
       - `hog_svm`（3 步）：`preprocess-hog`（`128×128` 灰度）→ `extract-hog`（明确 `cv.HOGDescriptor((128,128),(32,32),(16,16),(16,16),9)` 输出 1764 维，方向能量与 L2 统计**堆叠**于主图视图内）→ `hog-svm-classify`（`StandardScaler + CalibratedClassifierCV(SVC())`）；
       - `lbp_color_tree`（5 步双分支并行 DAG）：`resize-128` → 可折叠 Stage「纹理与颜色特征提取」(`extract-lbp` 256 维 8 邻域纹理 ∥ `extract-hsv` 3×16=48 维 HSV 直方图) → `concat-features`（304 维）→ `tree-classify`（`DecisionTreeClassifier(max_depth=6)`）。
    2. **其余 5 个深度网络（全架构真实 `detailNodes` + 可折叠多 Stage + 模型专属汇聚与分类头）**：
       - **AlexNet**：**2 个 Stage**（Stage 1 `浅层大核卷积 (11×11→5×5)` 含 `Conv1`/`Pool1`/`Conv2`/`Pool2`，Stage 2 `深层 3×3 卷积栈` 含 `Conv3`/`Conv4`/`Conv5`/`Pool5`，**2 个 Stage 全部默认展开**），后接专属 `AdaptiveAvgPool2d((6, 6))`（9216 维）与 3 层全连接头（`Dropout(0.5)+Linear(9216,4096)` × 2 → `Linear(4096,1000)`）。**保持真实单路拓扑**以匹配后端运行的 `torchvision` 官方权重，并在模型简介及 `Conv1`/`Conv2`/`Conv4`/`Conv5`「原理」中明确注记 2012 原论文双 GTX 580 `groups=2` 模型并行（96/256/384/384/256 通道）与 2014/`torchvision` 单路实现（64/192/384/256/256 通道）的历史演化差异；
       - **VGG-16**：**5 个独立可折叠卷积块 Stage**（`Block 1` 2×3×3+Pool、`Block 2` 2×3×3+Pool、`Block 3` 3×3×3+Pool、`Block 4` 3×3×3+Pool、`Block 5` 3×3×3+Pool），**默认展开 `Block 1` 与 `Block 5`**、折叠 `Block 2–4`，后接 `AdaptiveAvgPool2d((7, 7))`（25088 维）与 3 层全连接头（`25088→4096→4096→1000`）；
       - **ResNet-18**：**`Stem` Stage + 8 个独立双分支并行残差块 Stage**（`Layer 1.0`～`Layer 4.1`），按真实模块结构忠实区分 `Layer 1.0/1.1/2.1/3.1/4.1` 的恒等捷径 `Identity Shortcut` 与 `Layer 2.0/3.0/4.0` 的 `1×1 (stride=2)` 下采样投影捷径 `Downsample Shortcut`（均呈 `主路径 Conv1→Conv2 ∥ Shortcut → Add+ReLU` 并行拓扑），**默认展开 `Layer 2.0`（展示投影捷径）与 `Layer 4.1`（展示末层恒等捷径）**、其余 7 个折叠，后接 `AdaptiveAvgPool2d((1, 1))`（512 维）→ `Linear(512, 1000)`；
       - **MobileNetV3-Large**：**`Stem` Stage + 15 个独立倒残差 Stage（`Bneck 1`～`Bneck 15`，忠实区分无 Expand / 有 Expand、3×3 vs 5×5 DWConv、无 SE vs 有 SE、有/无残差加合及 ReLU vs Hardswish）+ `末层 1×1 投影`**，**默认展开 `Bneck 5`（28×28，5×5+SE+Res）与 `Bneck 15`（7×7，160→960→160+SE+Res）**、其余折叠，后接 `AdaptiveAvgPool2d((1, 1))`（960 维）→ `Linear(960,1280) + Hardswish + Dropout(0.2) + Linear(1280,1000)`；
       - **ViT-B/16**：**`Patch Embedding` Stage（16×16 投影+196 Patch+CLS Token）+ 12 个独立 Pre-Norm 双残差编码块 Stage（`Encoder 1`～`Encoder 12`，各自呈 `(LN1+MSA ∥ Shortcut1 → Add1)` 串联 `(LN2+MLP ∥ Shortcut2 → Add2)` 拓扑）**，**默认展开 `Encoder 1` 与 `Encoder 12`**、折叠 `Encoder 2–11`，后接专属 `encoder.ln(z)[:, 0]` CLS Token 汇聚（768 维，零「CNN 或 ViT」歧义）→ `Linear(768, 1000)`。
- **严格区分主次输出（单一 `outputNodeIds: ['predictions']` + 附属信息内部堆叠）与全局主题 CSS**：
  - 9 个分类管线的 `outputNodeIds` 统一设为 `['predictions']`（即 `Top-K 双语预测`）。**禁止**把 Grad-CAM、设备/耗时明细、决策分数、决策路径、Imagenette-10 说明作为平行的外部主输出块展示：全部上述附属诊断信息按次级区块直接**堆叠在 `PredictionsRenderer.vue` 内部**（含候选类别行点击切换 `targetClassIndex` 并排对比）。
  - 全局外观审计：全面套用 `.wb-table` / `--wb-*` CSS 变量，所有代码框均开启 Python 语法高亮，确保无裸 HTML 无样式元素或违和边框。

## Risks / Trade-offs

- **[Risk] VGG-16 官方权重体积约 528 MB，全量准备耗时较长** → **Mitigation**：`prepare_models.py` 保留按模型名或轻量预设组分别准备能力，请求路径按需加载且仅未准备该模型权重时返回 HTTP 503，其余模型可独立运行。
- **[Risk] 传统分类器基于 Imagenette 10 类子集（`imagenette-10`），类别空间远小于 ImageNet-1K，用户上传 10 类之外的图像会强行落入这 10 类中** → **Mitigation**：接口显式返回 `labelSpace: "imagenette-10"` 与 10 个与 ImageNet-1K 对齐的类别清单，前端在传统分类模式明确展示「Imagenette 10 类支持范围」提示卡片及手工特征可视化重点，并允许在同批 Imagenette 样例上直接与经典/现代深度模型对比结果。
- **[Risk] 双图透视变形在误匹配未彻底剔除时可能投影到极大画布导致 OOM** → **Mitigation**：计算四个角点映射边界后即检查输出画布宽/高不超过 `4096` 像素，超限立即终止并返回 HTTP 422 可读错误。
- **[Risk] 删除 `/experiments/classic` 后旧浏览器 IndexedDB 缓存留存 `edge-detection` 分类记录** → **Mitigation**：确认 `experimentDatabase` / `sample-store` 只清理或读取当前注册分类，孤立旧分类键值不会被渲染，也不会报错阻塞新页面。

## Migration Plan

1. 清理前端「经典实验」重复分类及 `/experiments/classic`、清理后端 `algorithms.py` 与 `/api/process`，同步更新旧单测与文档；
2. 落地 `backend/matching/` 与 `backend/classification/`（3 个经典 CNN + 3 个 Imagenette 传统分类器 + 离线 SHA-256 资产准备与单测）；
3. 彻底删除此前另起一套的前端独立工作台代码与测试，在既有 `PipelineWorkspace` 管线框架上从零重建（新增 `pythonBackendExecutor` 含会话级请求缓存、`BooleanParameter`、Base64 PNG 缩略图、双图/后端动态样例自动加载，按真实算法原理拆分匹配拼接 3/5 步、传统分类 3/4/5 步并行 DAG 及深度分类 9 步可折叠五阶段特征演化 DAG）；
4. 运行全量后端 pytest（0 警告）、前端构建与 Vitest，并在本地 CPU / Apple Silicon MPS 前后端联合实机验收（含单步/全量运行与阶段折叠）后将实测耗时数据写入 `README.md` 验收文档。
