# Proposal

## Why

图像分类只给整图判断。学生需要查看像素如何形成区域，并比较传统分割与语义模型的输出。

## What Changes

- 按 docs/hw.md，图像分割属于可选主要任务，选择后至少用一种方法展示分割掩码、区域图或原图叠加结果。
- 本项目按 docs/platform-algorithms.md 第 6 节扩展至阈值分割（固定、Otsu、局部自适应）、分水岭、颜色 K-Means、DeepLabV3 和 LRASPP。支持查看分割过程、类别占比、点选高亮，并用同一素材对照两个语义模型的边缘和耗时。
- 新增独立分类和算法深链接，接入首页、导航、关于页、单图和视频取帧、原工作台单步执行、可折叠 3D 流程图与历史恢复。每步提供原理、代码和真实可视化。
- 对语义分割逐步核对公式、示例、流程依赖与实际模型产物，覆盖分类头、门控融合和极端宽高比的预处理保护。每项偏差增加独立回归单测。
- 范围仅限图像分割，不含另一分类的交付、模型训练、人脸识别、连续视频推理或跟踪。

## Capabilities

### New Capabilities

- `image-segmentation-lab`：图像分割方法、运行反馈、中间产物与对照。

### Modified Capabilities

- `workbench-navigation`：增加图像分割的分区入口、路由和项目说明。

## Impact

- 新增 backend/segmentation/、/api/segmentation、对应样例与测试。传统方法使用现有 OpenCV 接口，深度方法复用可选 PyTorch 环境。权重提前准备并校验。
- Vue 新增 segmentation 分类与算法定义，接入既有 Python 执行器、产物渲染和缓存。更新运行说明、接口文档与算法清单。
