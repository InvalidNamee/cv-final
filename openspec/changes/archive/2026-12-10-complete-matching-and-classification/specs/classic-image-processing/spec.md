# Spec Delta

## REMOVED Requirements

### Requirement: 处理失败后可重试
**Reason**: 原「经典实验」独立分类与 `/experiments/classic` 页面及后端 `/api/process` 接口已整体下线，原有失败反馈与重试能力由「基础图像处理」与「特征提取与匹配」分类各自提供。
**Migration**: 迁移至 `basic-image-processing-lab` 与 `feature-extraction-lab` 中的「参数与失败反馈」需求。

### Requirement: 桌面同屏操作
**Reason**: 不再单独维护 `/experiments/classic` 入口。
**Migration**: 迁移至 `pipeline-workbench` 与 `basic-image-processing-lab` 中的工作台同屏布局需求。

### Requirement: 分步操作与状态提示
**Reason**: 不再单独维护 `/experiments/classic` 分类记忆与入口。
**Migration**: 迁移至 `basic-image-processing-lab`、`feature-extraction-lab` 与 `pipeline-workbench`。

### Requirement: 克制的交互过渡
**Reason**: 过渡动画与减少动效约束已统一归口至全局规范，无需在退役的经典分类中重复声明。
**Migration**: 迁移至 `motion-preference` 与 `pipeline-workbench`。

### Requirement: 运行 Canny 流程并查看节点
**Reason**: Canny 边缘检测已正式归属于「基础图像处理」分类。
**Migration**: 迁移至 `basic-image-processing-lab`（含已定义的 Canny 流程及可折叠模块）。

### Requirement: 在同一工作台运行五类经典实验
**Reason**: 五项经典实验（高斯平滑、直方图均衡化、预设核卷积、Canny、FAST）已全部并入「基础图像处理」与「特征提取与匹配」，`/experiments/classic` 与后端 `POST /api/process` 一并移除。
**Migration**: 前四项归入 `basic-image-processing-lab`，FAST 角点检测归入 `feature-extraction-lab`。

### Requirement: 展示各经典方法的真实结果
**Reason**: 原经典实验已合并至基础与特征分类。
**Migration**: 迁移至 `basic-image-processing-lab` 的「展示真实中间产物」与 `feature-extraction-lab` 的「展示实际关键点与描述子」。

### Requirement: 每个操作步骤都有可对照的原理讲解
**Reason**: 原经典实验已合并至基础与特征分类。
**Migration**: 迁移至 `basic-image-processing-lab` 与 `feature-extraction-lab` 的「逐步讲解与同坐标证据」。

### Requirement: 逐像素查看卷积运算
**Reason**: 高斯平滑与预设核卷积已归属「基础图像处理」分类。
**Migration**: 迁移至 `basic-image-processing-lab` 中的「保留迁移实验的逐像素、映射与 Canny 局部证据」。

### Requirement: 逐步追踪直方图均衡化映射
**Reason**: 直方图均衡化已归属「基础图像处理」分类。
**Migration**: 迁移至 `basic-image-processing-lab` 中的「保留迁移实验的逐像素、映射与 Canny 局部证据」。

### Requirement: 查看 FAST 候选的圆周判定与筛选
**Reason**: FAST 角点检测已归属「特征提取与匹配」分类。
**Migration**: 迁移至 `feature-extraction-lab` 中的「运行并入本页的 FAST 角点实验」场景与局部证据展示。

### Requirement: 查看 Canny 各步的局部计算证据
**Reason**: Canny 边缘检测已归属「基础图像处理」分类。
**Migration**: 迁移至 `basic-image-processing-lab` 中的「保留迁移实验的逐像素、映射与 Canny 局部证据」。

### Requirement: 联动同一产物的多种视图
**Reason**: 多视图联动已在目标基础与特征工作台中完整承接。
**Migration**: 迁移至 `basic-image-processing-lab` 的「多视图联动」与 `feature-extraction-lab`。
