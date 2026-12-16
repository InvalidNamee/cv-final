# Proposal

## Why

分类结果无法回答物体在哪里。用同一张图追踪滑窗、候选区域和两类深度检测器如何得到最终框。

## What Changes

- 按 docs/hw.md，目标检测属于可选主要任务，选择后至少用一种方法定位目标，查看类别、分数、框与未检出状态。
- 本项目按 docs/platform-algorithms.md 第 7 节扩展至滑窗 HOG+SVM、选择性搜索、Faster R-CNN 和 YOLOv8n。按同一素材对比两阶段与单阶段检测的耗时和框。候选区域独立标注，不计为检测结果。
- 新增独立分类和算法深链接，接入首页、导航、关于页、单图和视频取帧、原工作台单步执行、可折叠 3D 流程图与历史恢复。每步提供原理、代码和真实可视化。
- 对目标检测逐步核对公式、示例、流程依赖与实际模型产物，覆盖边界窗口、分割判据、框坐标、分数、筛选和多尺度连接。每项偏差增加独立回归单测。
- 范围仅限目标检测，不含另一分类的交付、模型训练、人脸识别、连续视频推理或跟踪。

## Capabilities

### New Capabilities

- `object-detection-lab`：目标检测方法、运行反馈、中间产物与对照。

### Modified Capabilities

- `workbench-navigation`：增加目标检测的分区入口、路由和项目说明。

## Impact

- 新增 backend/detection/、/api/detection、对应样例与测试。采用 OpenCV contrib，YOLO 增加可选 Ultralytics 依赖。权重提前准备并校验。
- Vue 新增 detection 分类与算法定义，接入既有 Python 执行器、产物渲染和缓存。更新运行说明、接口文档与算法清单。
