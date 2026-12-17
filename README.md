# 计算机视觉实验平台

本机运行的 B/S 计算机视觉交互实验平台（Vue 3 + TypeScript + Vite + OpenCV.js WASM / Python + FastAPI + PyTorch + OpenCV）。支持本地图片（JPEG/PNG）与视频静态帧输入，将完整计算链路呈现为可交互的 3D 流程图，并为每一步提供「原理」「代码」「可视化」三块讲解与真实中间产物预览。

## 实验模块总览

| 实验模块 | 路由 | 覆盖算法与方法 | 执行环境 |
| --- | --- | --- | --- |
| 基础图像处理 | `/experiments/basic` | 颜色空间、灰度/几何归一化、高斯平滑、中值滤波、对比度、直方图均衡化、Gabor、边缘导数、LoG/DoG、积分图、连通域、Canny | 浏览器 CPU（OpenCV.js） |
| 特征提取与匹配 | `/experiments/features` | Harris、FAST、ORB、Gabor 组、K-Means、BoW、特征融合；SIFT 尺度空间、双图特征匹配（SIFT/ORB + RANSAC）与图像拼接 | 浏览器 CPU / 本地后端（CPU） |
| 图像分类 | `/experiments/classification` | 传统（BoW+SVM、HOG+SVM、LBP+颜色+决策树）；深度（AlexNet、VGG-16、GoogLeNet、ResNet-18、MobileNetV3-Large、ViT-B/16，含多层特征图与 Grad-CAM） | 本地后端（CPU / MPS / CUDA） |
| 目标检测 | `/experiments/detection` | 滑窗 HOG+SVM、选择性搜索、Faster R-CNN（ResNet-50 FPN V2）、YOLOv8n，支持同图双模型对照 | 本地后端（CPU / MPS / CUDA） |
| 图像分割 | `/experiments/segmentation` | 阈值分割（固定/Otsu/自适应）、分水岭、颜色 K-Means、DeepLabV3（ResNet-50）、LRASPP（MobileNetV3-Large），支持同图双模型对照 | 本地后端（CPU / MPS / CUDA） |
| 实时人脸追踪 | `/experiments/tracking` | YuNet（5 关键点）、Viola-Jones Haar、ByteTrack（双阶段关联）、SORT（单阶段关联），支持内置示例、上传视频与本地摄像头 | 本地后端（CPU） |

## 快速开始

### 1. 环境要求

- Python `>= 3.12` 与 [uv](https://docs.astral.sh/uv/)
- Node.js `>= 22.12`（推荐 Node.js 24 LTS）与 npm

### 2. 后端依赖与模型权重准备

首次安装依赖需联网，在 `backend/` 目录下按运行环境二选一安装（CPU/MPS 与 CUDA 12.8 扩展依赖互斥）：

```sh
cd backend

# 基础安装（匹配/拼接、传统分类与传统分割）
uv sync --locked

# Apple Silicon Mac 或 CPU 完整环境（含全部深度学习分类、检测、分割与 YOLO）
uv sync --locked --extra classification --extra detection

# Windows / Linux x86-64 NVIDIA CUDA 12.8 完整环境
uv sync --locked --extra classification-cuda --extra detection-cuda
```

下载并校验本地模型权重与传统分类资产（默认保存至 `backend/models/`，可通过环境变量 `CV_MODEL_DIR` 自定义；已准备好后可加 `--verify-only` 仅做 SHA-256 校验，运行时完全离线）：

```sh
cd backend
uv run --no-sync python -m classification.prepare_traditional
uv run --no-sync python -m classification.prepare_models --models all
uv run --no-sync python -m detection.prepare_models --models all
uv run --no-sync python -m segmentation.prepare_models --models all
uv run --no-sync python -m tracking.prepare_models
# 校验（或重新生成）实时人脸追踪实拍示例视频：
uv run --no-sync python -m tracking.prepare_samples --verify-only
```

> 使用 `--extra classification`、`--extra detection` 等时，启动后端服务请保持 `PYTORCH_ENABLE_MPS_FALLBACK` 未设置或为 `0`，由服务统一处理设备选择与回退。

### 3. 启动本地前后端服务

在两个终端中分别启动后端与前端：

```sh
# 终端 1：启动后端 API（127.0.0.1:8000）
cd backend
uv run --no-sync uvicorn main:app --host 127.0.0.1 --port 8000

# 终端 2：安装并启动前端开发服务器（127.0.0.1:5173）
cd frontend
npm ci
npm run dev
```

启动后访问 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)，可通过 `GET http://127.0.0.1:8000/api/health` 检查后端健康状态（返回 `{"status":"ok"}`）。

## 常用测试与构建

```sh
# 后端单元测试（在 backend/ 目录）
cd backend && uv run --no-sync pytest

# 前端单元测试与类型检查构建（在 frontend/ 目录）
cd frontend && npm run test
cd frontend && npm run build
```

## 相关文档

- [后端接口说明](backend/API.md)：各工作台 API 请求参数、响应结构与错误码
- [后端算法与参数说明](backend/ALGORITHMS.md)：后端实现细节、模型清单与默认超参数
- [平台算法清单](docs/platform-algorithms.md)：全平台已接入算法与节点一览
- [算法分类体系](docs/algorithm-taxonomy.md)：实验分类组织规范

> 内置示例图像与实拍短视频分别源自 `scikit-image` / NASA / Library of Congress（Public Domain / CC0-1.0）及 Intel IoT DevKit `sample-videos`（CC-BY-4.0），具体来源与许可证记录于各目录 `manifest.json`。
