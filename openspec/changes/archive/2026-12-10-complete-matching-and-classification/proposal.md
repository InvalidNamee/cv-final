# Proposal

## Why

当前「经典实验」页（5 项）与「基础图像处理」「特征提取与表示」完全重叠，且后端仍残留未使用的旧 `POST /api/process` 与 `backend/algorithms.py`；「特征提取与表示」缺少课件第 2 章核心的双图特征匹配与图像拼接实例；「图像分类」已完成三模型现代后端，但尚缺传统非神经网络方法、经典 CNN 演进对照及前端分类实验页。本变更一次性完成去重清理与特征匹配、图像分类两大章节的端到端闭环。

## What Changes

- **BREAKING · 彻底删除「经典实验」独立分类与旧后端处理接口**：
  - 前端删除 `ClassicPage.vue`、`/experiments/classic` 路由（直接访问返回 404）、`frontend/src/categories/classic.ts`、`classicExperiments.ts` 及导航/首页/关于页中的「经典实验」入口；原有 5 项实验定义与全部局部证据直接归属「基础图像处理」（高斯平滑、直方图均衡化、预设核卷积、Canny）与「特征提取与匹配」（FAST），不丢失任何原有教学功能。
  - 后端删除 `POST /api/process`、`backend/algorithms.py` 及对应旧单测，保留 `backend/processing.py` 公共上传/解码辅助函数与 `GET /api/health`。
- **补齐「特征提取与匹配」章节（前后端）**：
  - 将「特征提取与表示」（`/experiments/features`）更名为「**特征提取与匹配**」，保留原有 7 项单图前端 OpenCV.js 实验，并在第 1 小类「角点与局部特征」新增单图 **SIFT 局部特征 (`sift`)**（使局部特征小类完整涵盖 Harris、FAST、SIFT、ORB 四项），以及新增第 4 小类「**特征匹配与拼接**」（含「特征点匹配」与「图像拼接」两项双图实验）。由于前端 `@techstark/opencv-js` WASM 不含 SIFT，单图 `sift` 复用本页已接入的 `pythonBackendExecutor` 调用后端 `POST /api/matching/sift`，拆分为 4 步 `PipelineDefinition`（灰度化 → 高斯与 DoG 尺度空间 → 极值筛选与主方向分配 → 128 维梯度方向描述子），配套 5 项带行内说明的参数。
  - 后端新建独立子包 `backend/matching/`，提供 `GET /api/matching/samples`、`POST /api/matching/sift`（单图 SIFT 高斯/DoG 金字塔、Rich Keypoints 与 128 维描述子）、`POST /api/matching/match`（SIFT/ORB 特征检测 → BFMatcher + Lowe 比率检验 → RANSAC 单应性矩阵估计）与 `POST /api/matching/stitch`（透视变换 `cv.warpPerspective` + 重叠区域融合），配套内置双视角重叠样例集 `backend/samples/matching/`；前端将第 4 小类中的「特征点匹配」（3 步 DAG：关键点检测 → 比率检验粗匹配 → RANSAC 单应性估计）与「图像拼接」（5 步 2 阶段 DAG：可折叠匹配几何阶段 → 透视变换 → 重叠区融合）重建为标准双输入 `PipelineDefinition`，由注册进 `pipelineRegistry` 的 `pythonBackendExecutor` 执行并支持「运行全部」与「单步运行」，将 3×3 单应性矩阵表与内点统计堆叠至 `RANSAC 内外点与单应性矩阵` 主节点上；对匹配拼接与 SIFT 全部步骤对标 GoogLeNet 示范粒度升级：无歧义自包含 Python 代码模板（消除 `# 或 cv.ORB_create()` 等歧义写法）、KaTeX 公式、分段原理及全部右侧参数行内 `description`，完整复用 `PipelineWorkspace` 与 `workbench.css` 统一样式体系。
- **补齐「图像分类」章节（前后端）**：
  - 注：`googlenet` 已在已归档变更 `refine-googlenet-inception-v1` 中完成全部 9 块 Inception（79 项 `detailNodes`）、自包含 PyTorch 代码及右侧开关裁剪，作为可读性示范模板；本变更在此基础上对其余 **5 个深度网络**（`alexnet`、`vgg16`、`resnet18`、`mobilenet_v3_large`、`vit_b_16`）与 **3 个传统分类器**（`bow_svm`、`hog_svm`、`lbp_color_tree`）全面对标 GoogLeNet 粒度重做：
  - 后端在现有 `backend/classification/` 基础上扩展：
    1. **经典与现代 6 CNN/ViT 全架构 `detailNodes` 捕获**（`torchvision` 官方 `IMAGENET1K_V1`）：`alexnet` 8 项（全 5 卷积 + 3 池化）、`vgg16` 18 项（Block 1–5 全部 13 卷积 + 5 池化）、`resnet18` 29 项（Stem 2 层 + 全 8 个 BasicBlock 与 3 处 `1×1` 下采样捷径）、`mobilenet_v3_large` 69 项（Stem + 全 15 个 InvertedResidual 子层 + 末层 1×1 投影）、`vit_b_16` 61 项（Patch 投影 + 全 12 个 EncoderBlock 的 `ln_1`/`self_attention`/`ln_2`/`mlp`/`out`，连同已归档 `googlenet` 79 项），保留既有 5 阶段 `stages` 向后兼容并在结束后清除全部临时钩子与梯度。
    2. **3 个传统非神经网络分类器**（OpenCV + `scikit-learn`，CPU 离线推理）：`bow_svm`、`hog_svm`、`lbp_color_tree`，基于 **Imagenette-320** 离线拟合固化本地 `.joblib` 模型与验证清单并做 SHA-256 校验，返回步骤 1 标准化预览图（`resizedImageBase64` / `grayImageBase64`）、手工特征可视化、决策分数/路径与中英预测。
  - 前端按模型分文件重做（`frontend/src/algorithms/classification/*.ts`）并接入统一 `PipelineWorkspace`：
    - 传统方法保持 3–5 步拓扑（含 `lbp_color_tree` 5 步双分支并行 DAG，`hog_svm` 堆叠统计），全面升级为与 `traditional.py` 参数 100% 一致的自包含 Python 代码、KaTeX 公式与分段原理；
    - 其余 5 个深度网络按各自真实完整架构搭建可折叠多 Stage 拓扑并默认展开代表性 Stage（AlexNet 单路 2 Stage 全展开并在描述与原理中明确注记 2012 双 GPU `groups=2` 与 2014/`torchvision` 单路演化差异；VGG-16 5 个 Block Stage 默认展开 `Block 1` 与 `Block 5`；ResNet-18 `Stem` + 8 个双分支并行残差 Stage 忠实区分恒等与 `1×1 s=2` 投影捷径、默认展开 `Layer 2.0` 与 `Layer 4.1`；MobileNetV3-Large `Stem` + 15 个倒残差 Stage + `末层 1×1 投影`、默认展开 `Bneck 5` 与 `Bneck 15`；ViT-B/16 `Patch Embedding` + 12 个 Pre-Norm 双残差编码块 Stage、默认展开 `Encoder 1` 与 `Encoder 12` 及专属 `encoder.ln(z)[:, 0]` CLS 提取）；
    - **统一控件与自包含可读代码**：所有深度模型统一移除 `生成特征图` 与 `生成 Grad-CAM` 开关（默认始终启用），右侧「全局控件」仅保留 `候选类别数 (topK)` 与 `Grad-CAM 目标类别 (targetClassIndex)` 并全部展示行内说明文字；所有步骤代码采用自包含 `nn.Conv2d` / `nn.BatchNorm2d` / `nn.MultiheadAttention` / OpenCV 定义与 Python 语法高亮，严禁出现 `register_forward_hook`、不透明数组下标（如 `features[24]`、`block[0]`、`layer4[0]`）或「CNN 或 ViT」等跨模型歧义文案；
    - **严格主次输出收敛**：全部 9 个分类管线仅将 `Top-K 双语预测` 设为唯一主输出（`outputNodeIds: ['predictions']`），Grad-CAM（含候选类别点击切换与双类对比）、决策分数/路径、`timingMs` 与 Imagenette-10 说明全部堆叠进主输出中而不单列平行结果块。
- **范围与边界说明**：
  - **作业必选基线**（见 [作业需求](../../../docs/hw.md)）：保留并整合基础与特征实验、交付本地图像分类能力（至少 1 个预训练分类模型 + 前端展示 + 样例 + 文档）以及本机 CPU 验收基线。
  - **本项目增强项**：清理重复分类、新增双图 SIFT/ORB 匹配与全景拼接、补齐「传统手工特征 → AlexNet/VGG-16/GoogLeNet → ResNet-18/MobileNetV3/ViT」完整演进路线、5 阶段特征图与可交互 Grad-CAM，以及 MPS/CUDA 设备实机验证。
  - **本变更不包含**：图像分割、目标检测、人脸检测与识别、视频目标跟踪、传统学习在线训练调参（现有 `/experiments/traditional` 占位说明保留）以及云端/公网部署。

## Capabilities

### New Capabilities

- `feature-matching-stitching`: 单图 SIFT 尺度空间与 128 维局部描述子提取，以及双图 SIFT/ORB 特征点匹配、RANSAC 单应性估计与透视拼接融合的后端接口及前端交互工作区能力。

### Modified Capabilities

- `image-classification-lab`: 在已归档 `refine-googlenet-inception-v1` 的主规范基础上，将完整微结构 `detailNodes` 捕获、多 Stage 可折叠拓扑、移除深度学习切换开关、全自包含 PyTorch/OpenCV/scikit-learn 可读代码与参数行内说明扩展覆盖其余 5 个深度网络与 3 个传统非神经网络分类器。
- `workbench-navigation`: 移除经典实验路由与入口（`/experiments/classic` 返回 404），将特征分类更名为特征提取与匹配，并新增图像分类主导航与首页/关于页入口。
- `basic-image-processing-lab`: 直接承接高斯平滑、直方图均衡化、预设核卷积与 Canny 四项实验及其局部计算证据，移除对独立经典实验页的引用。
- `feature-extraction-lab`: 更名为特征提取与匹配，直接承接 FAST 角点实验，在「角点与局部特征」小类补充单图 SIFT 局部特征，新增「特征匹配与拼接」第四小类并更新未实现方法说明。
- `classic-image-processing`: 退役独立的经典实验分类与后端 `POST /api/process` 接口，原有五项实验完整迁移至 `basic-image-processing-lab` 与 `feature-extraction-lab`。

## Impact

- **前端影响**：删除 `ClassicPage.vue`、`categories/classic.ts`、`classicExperiments.ts` 与旧旁路（`remote-workbench.css`、`inputPreview.ts`、`MatchingWorkspace.vue`、`ClassificationWorkspace.vue`、`ClassificationResults.vue` 及 `<slot name="remote">`）；新增单图 `siftExperiment.ts` 接入第 1 小类并升级 `matchingExperiments.ts`、`operations/backend/matching.ts`（含 5+5 参数行内说明与无歧义代码模板）；按 GoogLeNet 模板将分类流水线重构为分文件模块 `algorithms/classification/{alexnet,vgg16,resnet18,mobilenetV3,vit}.ts`，升级 `classificationExperiments.ts`（传统 3 项）与 `operations/backend/classification.ts`，统一移除全部深度模型的 `includeFeatureMaps` / `includeGradCam` 开关并补齐自包含代码与说明；同步更新对应布局与组件 Vitest 单测。
- **后端影响**：在 `backend/matching/` 扩展 `POST /api/matching/sift` 单图尺度空间与 128 维描述子端点及测试；在 `backend/classification/registry.py` 扩展其余 5 个深度模型的全架构 `detailNodes` 定义（8 / 18 / 29 / 69 / 61 项，保留 5 阶段 `stages` 兼容与 `finally` Hook 清理）并同步更新 `test_explain.py`。
- **文档影响**：同步更新 [backend/API.md](../../../backend/API.md)、[backend/ALGORITHMS.md](../../../backend/ALGORITHMS.md)、[README.md](../../../README.md) 与 [platform-algorithms.md](../../../docs/platform-algorithms.md) 的对应实现状态。
