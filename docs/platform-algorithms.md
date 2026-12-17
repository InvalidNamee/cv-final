# 平台目标分类与算法实现规划

更新日期：2026-12-08。

## 1. 文档定位与分类调整原则

本文定义本计算机视觉实验平台**实际计划实现与展示的算法分类体系**，用以指导后续前后端功能开发、子包拆分与教学演示设计，并与现有文档形成清晰分工：

- [作业开发需求](hw.md)：定义课程大作业的交付边界（本机 B/S 架构、前后端分离、本地样例与 README、代码可讲解性）。
- [课件与项目算法分类整理](algorithm-taxonomy.md)：覆盖全部 9 章课件的知识总览。
- **本文（`platform-algorithms.md`）**：从课程范围中收口出平台**真正要实现**的 **7 大分类（5 核心 + 2 扩展）**，并写明每类的算法/模型、可调参数、可解释中间产物、运行端边界与实施先后顺序。

### 1.1 直接删除「经典实验」独立分类（明确声明）
原工作台中的「经典图像处理 / 经典实验（`/experiments/classic`）」仅包含 5 个实验。逐项核对去向后：
- `高斯平滑`、`直方图均衡化`、`预设核卷积`、`Canny 边缘检测` → **已全部复用并归入「基础图像处理」**；
- `FAST 角点检测` → **已全部复用并归入「特征提取与匹配」**。

所有核心实验均有明确归属、无不可迁移项。因此在新的分类规划中**明确声明直接删除「经典实验」独立分类**：已移除原路由、页面与分类注册，教学流程保留在两处对应工作台。

### 1.2 图像匹配与拼接并入「特征提取与匹配」
「图像匹配与拼接」体量较少，单设一级页面过于单薄；而核心算子（SIFT / ORB / 匹配筛选）与局部特征提取天然一脉相承。因此将其作为第 4 小类合并入 **「特征提取与匹配」**，使一级分类聚焦且层次清晰。

### 1.3 前后端分工与计算边界
- **前端浏览器端（OpenCV.js 4.12 WASM · CPU）**：负责轻量、可按原子算子拆分为 DAG 流程图与中间特征滑块的单图基础/特征算法，保持离线免后端可运行。
- **后端服务端（Python · OpenCV-contrib / scikit-learn / PyTorch & torchvision / Ultralytics）**：负责传统机器学习分类与暴力滑窗/区域搜索、深度模型推理、双图几何匹配拼接、小型人脸库检索及跨帧视频跟踪。每个视觉任务独占 `backend/<task>/` 子包，深度模型与 GPU 路径统一按 `CUDA → MPS → CPU` 自动探测，并严格从本地目录（`CV_MODEL_DIR`）加载离线权重，严禁请求期隐式联网下载。

---

## 2. 平台目标分类总览（5 核心 + 2 扩展）

| 序号 | 目标分类 | 建议前端路由 / 后端子包 | 定位 | 输入形式 | 执行端与核心库 | 当前状态 | 对应大作业要求 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 基础图像处理 | `/experiments/basic` | 核心 | 单图 / 视频静态帧 | 前端 OpenCV.js（CPU） | **已完成（14 项）** | 必选基线 |
| 2 | 特征提取与匹配 | `/experiments/features` + `backend/matching/` | 核心 | 单图 / 视频帧 + 双图 | 前端 OpenCV.js + 后端 OpenCV-Python | 8 项单图实验（含后端单图 SIFT）及 2 项双图实验已接入 | 必选基线 + 课件第 2 章实例 |
| 3 | 图像分类 | `/experiments/classification` + `backend/classification/` | 核心 | 单图 / 视频静态帧 | 后端 OpenCV + scikit-learn + PyTorch/torchvision | 9 种方法已接入前后端 | 优先视觉任务 |
| 4 | 图像分割 | `/experiments/segmentation` + `backend/segmentation/` | 核心 | 单图 / 视频静态帧 | 后端 OpenCV-Python + PyTorch/torchvision | **已接入（5 项）** | 可选主要任务 |
| 5 | 目标检测 | `/experiments/detection` + `backend/detection/` | 核心 | 单图 / 视频静态帧 | 后端 OpenCV-contrib + PyTorch/torchvision + Ultralytics YOLOv8n | **已接入（4 项）** | 可选主要任务 |
| 6 | 人脸检测与识别 | `/experiments/face` + `backend/face/` | 扩展 | 单图 / 视频帧 + 小型本地人脸库 | 后端 OpenCV-Python | 待实现（扩展） | 扩展模块 |
| 7 | 实时人脸追踪 | `/experiments/tracking` + `backend/tracking/` | 扩展 | 内置短视频 / 上传视频 / 本地摄像头 | 后端 OpenCV（YuNet/Haar + Kalman）+ SciPy | **已接入（2 检测器 × 2 追踪器）** | 扩展模块 |

> **说明**：原「经典实验」（`/experiments/classic`）直接删除并复用归位至第 1、2 类；「传统学习与降维」占位页（`/experiments/traditional`）已移除，不作为可运行分类。

---

## 3. 基础图像处理（核心 · 已完成 14 项）

对应实现：[basic/index.ts](../frontend/src/algorithms/basic/index.ts)、[canny.ts](../frontend/src/algorithms/basic/canny.ts)。

| 小类 | 已实现实验 | 关键库调用与核心步骤 | 主要可调参数 | 状态 |
| --- | --- | --- | --- | --- |
| 表示与归一化 | 颜色空间转换 | `cv.cvtColor`（RGBA/灰度/HSV）与 `cv.split` 通道拆解 | 目标颜色空间 | 已完成 |
| 表示与归一化 | 灰度归一化 | `cv.minMaxLoc` + `convertTo` 线性拉伸至 `[0, 255]` | — | 已完成 |
| 表示与归一化 | 几何归一化 | `cv.getRotationMatrix2D` + `cv.warpAffine` 仿射重采样 | 旋转角度、缩放比例 | 已完成 |
| 平滑与增强 | 高斯平滑* | 脉冲生成高斯核 + `cv.filter2D` + `convertTo` 8 位输出 | 核大小（3/5/7） | 已完成 |
| 平滑与增强 | 中值滤波 | `cv.medianBlur` 非线性邻域排序滤波 | 核大小 | 已完成 |
| 平滑与增强 | 对比度调整 | `cv.convertScaleAbs` 增益缩放及前后灰度分布对照 | 对比度增益 | 已完成 |
| 平滑与增强 | 直方图均衡化* | `cv.calcHist` → `cv.integral` 累计映射 → `cv.LUT` 查找表（支持阶段折叠） | — | 已完成 |
| 平滑与增强 | Gabor 增强 | 解析公式生成 Gabor 核 + `cv.filter2D` 纹理响应 | 核尺寸、方向等 | 已完成 |
| 滤波与边缘 | 预设核卷积* | `cv.filter2D`（均值核 / 锐化核）与局部乘加证据 | 预设核类型 | 已完成 |
| 滤波与边缘 | 边缘与导数响应 | Roberts / Prewitt / Sobel / Laplacian / Kirsch / LoG 核卷积 | 算子核选择 | 已完成 |
| 滤波与边缘 | Canny 边缘检测* | 灰度化 → 高斯平滑 → Sobel 梯度与极坐标 → 非极大值抑制 → 双阈值与滞后连接（3 个可折叠模块） | 低/高阈值 | 已完成 |
| 尺度与统计 | LoG 与 DoG | 高斯拉普拉斯响应与双尺度高斯差分计算 | 尺度参数 | 已完成 |
| 尺度与统计 | 积分图 | `cv.integral` 计算前缀和矩阵及矩形求和验证 | — | 已完成 |
| 尺度与统计 | 连通域分析 | `cv.threshold` 二值化 + `cv.connectedComponentsWithStats` + 伪彩标注 | 二值化阈值 | 已完成 |

注：标 `*` 的 4 项由原「经典实验」并入（原已复用，无功能损失）。

---

## 4. 特征提取与匹配（核心 · 已接入）

对应实现：[features/index.ts](../frontend/src/algorithms/features/index.ts)、[sift.ts](../frontend/src/algorithms/features/sift.ts)、[matching.ts](../frontend/src/algorithms/features/matching.ts) 与 [matching 子包](../backend/matching/service.py)。同一分类下按实验配置支持**单图**（前 3 小类，7 项前端 OpenCV.js CPU 与 SIFT 后端 OpenCV-Python CPU）与**双图**（第 4 小类，后端 OpenCV-Python CPU）。

### 4.1 单图特征提取与编码（前 3 小类 · 已完成 8 项）

| 小类 | 已实现实验 | 关键库调用与核心步骤 | 主要可调参数 | 状态 |
| --- | --- | --- | --- | --- |
| 角点与局部特征 | Harris 角点检测 | `cv.cornerHarris` / `cv.goodFeaturesToTrack` 响应计算、选点与标记 | 灵敏度系数 `k`、质量阈值等 | 已完成 |
| 角点与局部特征 | FAST 角点检测* | `cv.FastFeatureDetector` 16 点邻域检测 + 非极大值抑制 + 标记 | 阈值（1–100） | 已完成 |
| 角点与局部特征 | SIFT 特征 | `POST /api/matching/sift` 高斯/DoG 尺度空间、Rich Keypoints 与 128 维描述子（4 步 DAG） | `nfeatures`、`nOctaveLayers`、`contrastThreshold`、`edgeThreshold`、`sigma` | 已完成 |
| 角点与局部特征 | ORB 特征 | `cv.ORB.detectAndCompute` 关键点检测与 32 字节二进制描述子热力图 | 关键点数上限等 | 已完成 |
| 纹理与梯度 | Gabor 滤波器组 | 四方向 Gabor 核并行滤波与方向能量融合（滤波组默认折叠 2×2 缩略图） | Gabor 尺度与参数 | 已完成 |
| 汇聚与聚类 | 视觉词袋（BoW） | ORB 描述子 → `cv.kmeans` 构建视觉词典 → `BFMatcher` 分配并统计词频 | 词典大小 `K` 等 | 已完成 |
| 汇聚与聚类 | K-Means 聚类 | 采样像素颜色特征 + `cv.kmeans` + 中心颜色量化 | 聚类数 `K` | 已完成 |
| 汇聚与聚类 | 特征融合 | 灰度直方图分支 + 梯度方向直方图分支分别 L1 归一化后向量拼接（梯度分支默认折叠） | — | 已完成 |

注：标 `*` 的 FAST 角点检测由原「经典实验」直接并入。

### 4.2 第 4 小类：特征匹配与拼接（双图输入 · 后端 OpenCV-Python）

呼应课件第 2 章实例（`计算机视觉ch2-实例-图像拼接.txt`）：
- **特征点匹配（双图）**：分别提取 `SIFT`（`cv.SIFT_create`）或 `ORB`（`cv.ORB_create`）关键点与描述子 → `BFMatcher` + Lowe 比率检验 → `cv.findHomography(..., cv.RANSAC)` 估算单应性矩阵 $H$；展示关键点图、初匹配 vs RANSAC 内外点连线对照、内点率统计与 $3\times 3$ 矩阵数值表。
- **图像拼接（双图）**：利用筛选后的 $H$ 矩阵执行 `cv.warpPerspective` 与重叠区加权融合，输出全景拼接结果；支持调节特征提取器（`sift`/`orb`）、比率阈值与 RANSAC 重投影阈值。

---

## 5. 图像分类（核心 · 传统非神经网络 + 经典与现代深度网络）

对应后端子包：[backend/classification/](../backend/classification/router.py)、[分类算法说明](../backend/ALGORITHMS.md#图像分类)、[分类接口契约](../backend/API.md#本地图像分类接口)。完整呈现课件第 3 章「**传统手工特征与浅层分类器 → 早期经典 CNN → 残差 CNN → 轻量 CNN → Vision Transformer**」的技术演进链。

### 5.1 传统非神经网络分类路线（OpenCV + `scikit-learn` · CPU）

基于 **Imagenette-320**（10 类真实 ImageNet 子集：丁鲷、英国史宾格犬、卡带播放器、链锯、教堂、圆号、垃圾车、汽油泵、高尔夫球、降落伞，与 ImageNet-1K 标签对齐）通过独立准备脚本离线拟合并本地固化轻量分类器资产（`.joblib` 与 SHA-256 清单，全离线加载、不提供在线训练系统）：

| 方法标识 | 特征提取 | 分类器 | 可解释中间产物 | 状态 |
| --- | --- | --- | --- | --- |
| `bow_svm` | SIFT → MiniBatchKMeans 视觉词典 → L2 词频直方图 | LinearSVC + 决策分数 Softmax | 关键点分布、词频与决策分数 | 已接入 |
| `hog_svm` | `HOGDescriptor` 图像梯度方向直方图 | `SVC` | 分块梯度方向可视化图、HOG 向量统计、各类决策分数 | 已接入 |
| `lbp_color_tree` | 局部二值模式（LBP）纹理直方图 + 颜色直方图 | DecisionTreeClassifier | 纹理与颜色直方图、决策路径 | 已接入 |

### 5.2 深度神经网络分类路线（PyTorch / torchvision `IMAGENET1K_V1` · 6 模型演进链）

统一复用 `backend/classification/` 架构（224×224 裁剪预览、归一化前后统计、5 阶段特征图热力图与 Top-4 通道拼图、统一 Grad-CAM 热力图与叠加图、离线 1000 类中英双语标签及分阶段耗时）：

| `algorithm` | 架构定位与教学重点 | 参数量 | Grad-CAM 与阶段说明 | 状态 |
| --- | --- | --- | --- | --- |
| `alexnet` | 经典大核 CNN（按实际 `torchvision` 单路建模，附注 2012 双 GPU `groups=2` 演化） | 61,100,840 | `detailNodes: 8`（Conv1–5 + Pool1/2/5），Grad-CAM 取 `features.10` | 已接入 |
| `vgg16` | 经典纯 $3\times 3$ 卷积深度堆叠代表 | 138,357,544 | `detailNodes: 18`（Block 1–5 全部卷积与池化），Grad-CAM 取 `features.28` | 已接入 |
| `googlenet` | Inception 多尺度并行分支拼接代表 | 6,624,904 | `detailNodes: 79`（Stem + 全 9 块 Inception + MaxPool3/4），Grad-CAM 取 `inception5b` | 已接入 |
| `resnet18` | 经典残差 CNN（区分恒等捷径与 $1\times 1$ 下采样投影捷径） | 11,689,512 | `detailNodes: 29`（Stem + 全 8 个 BasicBlock），Grad-CAM 取 `layer4` | 已接入 |
| `mobilenet_v3_large` | 轻量 CNN（深度可分离卷积 + 倒残差 + SE 注意力） | 5,483,032 | `detailNodes: 69`（Stem + 全 15 个倒残差子层 + 末层 1×1 投影），Grad-CAM 取 `features.16` | 已接入 |
| `vit_b_16` | Vision Transformer（$16\times 16$ 图块编码 + Pre-Norm 双残差自注意力） | 86,567,656 | `detailNodes: 61`（`conv_proj` + 全 12 个 Encoder 块），Grad-CAM 取 `ln_1` | 已接入 |

- 分类页使用九种模型的统一接口。深度权重运行 `uv run --no-sync python -m classification.prepare_models --models all`，传统资产运行 `uv run --no-sync python -m classification.prepare_traditional`。

---

## 6. 图像分割（核心 · 已接入）

覆盖课件第 4 章「传统分割」与「深度语义分割」两条路线：

### 6.1 传统分割路线（OpenCV-Python · CPU）
- **阈值分割**：固定阈值、Otsu 自动双峰阈值（`cv.THRESH_OTSU`）、局部自适应阈值（`cv.adaptiveThreshold`），并附带阈值位置的灰度直方图。
- **分水岭分割（Watershed）**：形态学去噪 → 距离变换（`cv.distanceTransform`）生成前景种子 → 膨胀划分背景与未知区域 → `cv.watershed` 输出区域与边界。
- **颜色聚类分割**：像素 K-Means（`cv.kmeans`）按色彩特征聚类输出区域伪彩图与聚类中心色板。

### 6.2 深度语义分割路线（PyTorch / torchvision · Pascal VOC 21 类）
| 模型（`algorithm`） | 架构定位 | 关键技术特点 | 输出与可解释产物 | 状态 |
| --- | --- | --- | --- | --- |
| `deeplabv3_resnet50` | 经典高精度语义分割 | 残差骨干 + 空洞空间金字塔池化（ASPP） | 伪彩分割掩码图、原图半透明叠加、按类别像素占比表（含背景）、点击类别高亮过滤掩码；中间产物含 Layer1–4 与五条 ASPP 分支 | 已完成 |
| `lraspp_mobilenet_v3_large` | 轻量级语义分割 | MobileNetV3 骨干 + 轻量 R-ASPP 解码器 | 同上，对比分割速度与边缘精细度；中间产物含高低层特征、全局池化门控与相加融合 | 已完成 |

---

实现入口：[segmentation/registry.py](../backend/segmentation/registry.py)、[traditional.py](../backend/segmentation/traditional.py)、[deeplab.py](../backend/segmentation/deeplab.py)、[lraspp.py](../backend/segmentation/lraspp.py) 与前端 [segmentation/index.ts](../frontend/src/algorithms/segmentation/index.ts)。传统方法只依赖基础 OpenCV；深度方法复用可选 PyTorch/torchvision 环境，权重经 SHA-256 校验后离线加载，设备按 CUDA → MPS → CPU 选择并记录回退原因。语义结果返回原图尺寸的无损类别索引、预览伪彩/单类掩码、边界和含背景的像素占比，类别高亮与透明度只改变渲染。本机 CPU/MPS 实测耗时与浏览器验收见 [README](../README.md#本地图像分割)。

## 7. 目标检测（核心 · 传统暴力滑窗 + 区域搜索 + 两阶段 + YOLO · 已接入）

完整贯穿课件第 5 章目标检测技术演进路线：**图像金字塔暴力滑窗 → 候选区域搜索 → 两阶段检测 → 单阶段 YOLO**：

### 7.1 传统目标检测与候选区域搜索（OpenCV-contrib · CPU）

| 方法标识 | 算法名称与核心原理 | 关键库调用与实现 | 可调参数与可解释中间产物 | 状态 |
| --- | --- | --- | --- | --- |
| `sliding_window_hog` | 图像金字塔 + 滑动窗口 + HOG+SVM（暴力滑窗代表） | `cv.HOGDescriptor` + `getDefaultPeopleDetector()`（零额外权重文件） | 调金字塔缩放步长 `scale`、窗口步幅 `winStride`、SVM 分数阈值与 IoU 抑制阈值；对比**多尺度滑窗 NMS 前密集重叠框**与 **NMS 抑制后最终框** | 已完成 |
| `selective_search` | 选择性搜索（Selective Search 候选区域生成，R-CNN 前身） | `opencv-contrib-python-headless` 中 `cv.ximgproc.segmentation.createSelectiveSearchSegmentation()` | 切换 `fast` / `quality` 策略与 Top-N 候选数；展示**过分割初始超像素块 → 层次合并 Top-N 候选框叠加图**，候选框不计入检测结果 | 已完成 |

### 7.2 深度目标检测路线（PyTorch / torchvision + Ultralytics · COCO 80 类）

| 模型（`algorithm`） | 架构路线与定位 | 依赖与本地权重 | 可调参数与输出产物 | 状态 |
| --- | --- | --- | --- | --- |
| `fasterrcnn_resnet50_fpn_v2` | 两阶段检测经典代表（RPN 候选框 + FPN + RoIAlign + 框回归） | PyTorch / torchvision（COCO 80 类离线权重 `fasterrcnn_resnet50_fpn_v2_coco-dd69338a.pth`） | `scoreThreshold`、`nmsThreshold`、`maxDetections`；输出边框叠加、中英类别表、计数及**未检出目标空态反馈**，中间产物含残差阶段、P2–P6、提议、RoIAlign 与双分支 | 已完成 |
| `yolov8n` | 经典单阶段端到端检测代表（YOLO 系列） | `ultralytics` 8.3.200（加载本地离线 `.pt` 权重，约 6 MB，支持 CUDA/MPS/CPU） | 同上，同时对比单阶段 vs 两阶段的推理耗时与检测框差异；中间产物含 C2f/SPPF 骨干、上下行融合与 P3/P4/P5 三尺度响应 | 已完成 |

---

实现入口：[detection/registry.py](../backend/detection/registry.py)、[traditional.py](../backend/detection/traditional.py)、[faster_rcnn.py](../backend/detection/faster_rcnn.py)、[yolo.py](../backend/detection/yolo.py) 与前端 [detection/index.ts](../frontend/src/algorithms/detection/index.ts)。共用 `/api/detection` 单图接口，按步骤返回金字塔/窗口/描述子/分数/抑制、初始分割/候选框、残差/FPN/RPN/RoIAlign/双分支、骨干/上下行融合/三尺度响应等真实产物。深度权重经 `CV_MODEL_DIR` 下的 SHA-256 校验后离线加载，设备按 CUDA → MPS → CPU 选择并记录回退原因；`opencv-contrib-python-headless` 提供 `ximgproc`，Ultralytics 固定 8.3.200 并由 `uv` 依赖元数据避免重复安装 `opencv-python`。本机 CPU/MPS 实测耗时与浏览器验收见 [README](../README.md#本地目标检测)。

## 8. 人脸检测与识别（扩展 · 待实现）

呼应作业扩展建议及课件第 6 章内容，演示「检测定位 → 关键点对齐裁剪 → 特征比对」识别流程：
- **人脸检测与对齐**：OpenCV `cv.FaceDetectorYN`（YuNet）检测人脸矩形框与 5 个面部关键点（双眼、鼻尖、左右嘴角），输出对齐裁剪后的标准人脸图像。
- **小型本地人脸库 1:N 识别**：调用 OpenCV `cv.FaceRecognizerSF`（SFace）提取人脸特征向量，在本地内存/JSON 维护的小型演示人脸库（支持导入演示人脸与自定义注册命名）中按余弦相似度匹配，支持调节判定阈值，输出匹配身份（含「陌生人/未匹配」拒识状态）与候选人相似度排行。

---

## 9. 实时人脸追踪（扩展 · 已接入）

呼应作业扩展建议及课件第 7 章内容，演示**跨帧连续多目标追踪**（区别于单帧图像算法）：
- **输入契约**：支持内置演示短视频（`backend/samples/tracking/`）、本地视频文件上传（MP4/WebM/MOV）与本地摄像头（`getUserMedia`）三种输入；前端按长边 ≤ 640 px 抽帧并以单飞行 HTTP 请求发送至会话端点 `/api/tracking/sessions/{sessionId}/frame`，支持拖动进度重置与生命周期自动回收。
- **检测器与多目标关联（CPU）**：后端支持切换 **YuNet**（`cv.FaceDetectorYN` + 5 关键点，离线校验 `face_detection_yunet_2023mar.onnx`）与 **Viola-Jones Haar**（内置 `haarcascade_frontalface_default.xml`），结合 8 维 `cv.KalmanFilter` 与 `scipy.optimize.linear_sum_assignment` IoU 匹配提供 **ByteTrack**（高低分双阶段关联）与 **SORT**（单阶段关联）对比；支持检测间隔跳帧仅预测（`predictedOnly`），逐帧返回轨迹、5 关键点、历史中心点轨迹及解码/检测/追踪分项耗时。
- **边界说明**：本模块聚焦人脸检测与跨帧 ID 持续追踪，1:N 身份识别（SFace + 本地人脸库）仍预留给独立的 `backend/face/` 子包。

---

## 10. 后端独立子包与依赖约定

后端严格按视觉任务划分子包，禁止将新任务模块直接堆砌在 `backend/` 根目录：

```text
backend/
├── main.py                      # FastAPI 入口，挂载各任务子包 router 与 /api/health
├── processing.py                # 公共限流读取、multipart 解析、图像解码（单图与双图）
├── algorithms.py                # 原有经典 CPU 算法（兼容保留）
├── classification/              # 图像分类子包（已按此结构重建，含传统与深度方法）
├── matching/                    # 特征匹配与拼接子包（双图匹配、RANSAC、拼接）
├── segmentation/                # 图像分割子包（传统阈值/分水岭/K-Means + DeepLabV3/LRASPP）
├── detection/                   # 目标检测子包（滑窗 HOG+SVM / Selective Search / Faster R-CNN / YOLOv8n）
├── face/                        # 人脸检测与识别子包（扩展：YuNet + SFace + 本地小库）
├── tracking/                    # 实时人脸追踪子包（已接入：YuNet/Haar + Kalman ByteTrack/SORT）
├── models/                      # 全局统一离线权重与模型文件目录（CV_MODEL_DIR）
├── samples/                     # 按任务分目录存放本地演示样例：<task>/
└── tests/                       # 与任务子包同构的测试目录：tests/<task>/
```

- **依赖升级边界**：基础服务继续保留最小运行依赖；图像分类与深度分割/检测按 `uv` 可选依赖管理；引入 `Selective Search` 与 `CSRT`/`KCF` 时将 OpenCV 包统一切换为 `opencv-contrib-python-headless`；传统分类已使用基础依赖 `scikit-learn`，后续 YOLO 按需声明 `ultralytics`（`ultralytics` 模型权重同样经本地文件与哈希检查后加载，不在请求链路联网下载）。

---

## 11. 明确不纳入本平台范围的课程项

- 传统学习在线训练调参系统、独立传统降维与模型微调训练平台；
- 第 8 章人体动作识别 / 时空定位 / 骨骼姿态估计；
- 指纹、虹膜生物特征识别；
- 第 1 章概述中的三维重建（NeRF、3D Gaussian Splatting）、生成式图像合成（GAN、VAE、扩散模型）与多模态大模型（CLIP、VQA）；
- 云端部署、对象存储、分布式队列或用户账号体系。

---

## 12. 建议分批实施路线图

1. **Batch 1（基础实验归并、特征匹配与分类）**：已接入基础、特征匹配与分类工作台，分类支持传统方法、经典 CNN 与现代架构。
2. **Batch 2（目标检测）**：已通过 `add-object-detection` 变更落地 `backend/detection/`（滑窗 HOG+SVM → Selective Search → Faster R-CNN → YOLOv8n）、`/api/detection` 与前端检测工作台、同图双模型对照。
3. **Batch 3（图像分割）**：已通过 `add-image-segmentation` 变更落地 `backend/segmentation/`（Otsu/固定/局部阈值、分水岭、颜色 K-Means + DeepLabV3 / LRASPP）、`/api/segmentation` 与前端分割工作台、掩码叠加、类别占比和同图双模型对照。
4. **Batch 4（按时间选做扩展）**：视课程剩余时间依次接入 `backend/face/`（小型人脸库检测与 1:N 识别）与 `backend/tracking/`（短视频首帧框选单目标跟踪）。
