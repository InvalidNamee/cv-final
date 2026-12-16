# Proposal

## Why

现有分类后端仅提供单模型 `resnet18` 最小骨架（仅返回 224×224 裁剪图与英文 Top-K 标签，缺少模型发现接口、可解释中间产物及独立模块化目录），不足以支撑课程中多路线模型对比与分步可视化讲解。需要将其完善为独立子包组织、多模型对比、可解释且可本地离线验收的图像分类后端。

## What Changes

- **接入三条代表性深度分类路线**：在原有 `resnet18`（经典残差 CNN，11,689,512 参数）基础上，补充 `mobilenet_v3_large`（轻量级 CNN，5,483,032 参数）与 `vit_b_16`（Vision Transformer，86,567,656 参数），均使用 `torchvision` 官方 `IMAGENET1K_V1` 预训练权重与一致的官方预处理。
- **重整为后端独立分类子包**：删除旧的扁平 `backend/classification.py` 与 `backend/tests/test_classification.py`，在 `backend/classification/` 下按注册表、双语标签、特征与归因可解释、推理服务、路由及权重准备脚本拆分子模块，测试同步迁入 `backend/tests/classification/`，避免后续接入分割、检测、跟踪等模块时根目录膨胀。
- **新增模型与设备发现接口**：新增 `GET /api/classify/models`，返回三模型元信息、本地权重就绪状态、可采集阶段清单及本机实际推理设备探测结果（`cuda`、`mps`、`cpu`）；即使分类依赖或部分权重未就绪也返回 HTTP 200 状态快照。
- **升级分类推理接口为可解释结构化输出**：升级 `POST /api/classify`，除既有 JPEG/PNG/视频帧 PNG 校验与 Top-K 预测外，补充归一化前后 R/G/B 通道统计、中英双语标签（含原始 `logit` 与完整 ImageNet-1K Softmax 概率 `score`）、5 个空间阶段特征图摘要（激活统计、通道均值热力图与前 4 强激活通道 2×2 拼图）+ 全局池化/CLS 特征向量摘要、基于目标类别的统一 Grad-CAM 热力图与原图叠加图，以及分阶段耗时 `timingMs`。
- **完善离线权重工具、演示样例与交付文档**：支持 `CV_MODEL_DIR` 多模型权重目录配置（向下兼容 `resnet18` 的 `CV_CLASSIFIER_WEIGHTS`）、独立一键权重下载与 SHA-256 校验脚本 `backend/classification/prepare_models.py`、离线 1000 类中英标签表 `imagenet1k_labels_zh.json`、本地演示样例集 `backend/samples/classification/`，并同步更新 `backend/ALGORITHMS.md`、`backend/API.md` 与 `README.md`。

| 范围分类 | 包含内容 | 对应说明 |
| --- | --- | --- |
| 作业基线（`docs/hw.md`） | 至少 1 个本地分类模型（ResNet-18）、本地推理预测与分数、演示样例、CPU 本地验收与接口/算法文档 | 满足大作业 B/S 图像分类最小交付要求 |
| 本变更增强项 | MobileNetV3-Large + ViT-B/16 三路线对比、分阶段特征图摘要、统一 Grad-CAM 热力图与叠加图、中英双语标签、MPS/CUDA 设备实机验收 | 便于课堂从预处理到注意力分布展开讲解，支撑后续前端对接 |
| 本变更不包含 | 前端分类实验页面接入、单次多模型对比接口（`/api/classify/compare`）、显式手动指定 `device` 参数、传统 BoW+SVM 分类器、模型微调训练、分割/检测/跟踪接口 | 均留待后续独立变更实施 |

## Capabilities

### New Capabilities

- `image-classification`：本机多模型图像分类的模型与设备查询、输入约束与预处理统计、分阶段特征图与 Grad-CAM 可解释产物、中英双语分类预测、离线权重准备与错误反馈。

### Modified Capabilities

## Impact

- 后端代码与目录：新增 `backend/classification/` 子包与 `backend/tests/classification/` 测试目录，移除旧扁平 `backend/classification.py` 与 `backend/tests/test_classification.py`，更新 `backend/main.py` 路由挂载。
- 资源与文档：新增 `backend/classification/assets/imagenet1k_labels_zh.json` 与 `backend/samples/classification/` 演示样例；同步更新 `backend/ALGORITHMS.md`、`backend/API.md` 与 `README.md`。
- 兼容边界：现有 `GET /api/health` 与 `POST /api/process` 接口契约及原有单测保持完全不变；分类依赖与权重缺失不影响经典图像处理接口。
- 方法来源见 [算法分类表](../../../docs/algorithm-taxonomy.md)。
