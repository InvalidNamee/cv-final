# Spec Delta

## MODIFIED Requirements

### Requirement: GoogLeNet 前端呈现完整可折叠 9 块 Inception v1 拓扑
在图像分类工作台选择 `googlenet` 时，中央流程图 SHALL 完整呈现实质结构：可折叠 `Stem`（默认展开）、9 个独立可折叠 4 分支 Inception 阶段（默认展开 `3a` 与 `5b`，其余 7 块默认折叠并支持单块与全部展开）、两次阶段间最大池化、全局平均池化与分类头，并将结果收敛至 `Top-K 双语预测` 主输出。工作台 SHALL 移除 `生成特征图` 与 `生成 Grad-CAM` 控件并默认始终生成两者。

#### Scenario: 默认查看 Inception 3a 高分辨率特征与 5b 末层多尺度融合
- **WHEN** 用户在 `/experiments/classification` 切换到 `GoogLeNet` 并运行流程
- **THEN** 右侧「全局控件」仅展示 `候选类别数`（`topK`）与 `Grad-CAM 目标类别`（`targetClassIndex`），不显示 `生成特征图` 或 `生成 Grad-CAM` 开关；画布仅发起一次后端推理即默认同时产出全部特征图与 Grad-CAM，`Stem` 完整展开，`3b`–`5a` 显示为紧凑折叠卡片，`Inception 3a`（28×28）与 `Inception 5b`（7×7）默认展开展示 4 路并行分支 → `Concat`，所有连线正交无碰撞，唯一主输出 `Top-K 双语预测` 内部堆叠 Grad-CAM 归因对比

#### Scenario: 按块或一键展开其余 Inception 模块查看特征演变
- **WHEN** 用户点击任意折叠态 Inception 模块（如 `Inception 4a`）的展开按钮或工具条「全部展开」
- **THEN** 对应 Inception 块展开展示 4 路并行分支与 `Concat` 节点，点击任一分支或卷积节点即可在「可视化」栏直接显示该层真实尺寸激活热力图与 4 通道拼图

### Requirement: 全架构可折叠多阶段拓扑、自包含可读讲解与主次输出收敛
全部分类管线 SHALL 按各自完整真实架构建模为多 `Stage` 可折叠 DAG（含代表性默认展开块，AlexNet 保持单路 2 阶段并对 2012 双 GPU `groups=2` 与 `torchvision` 单路演化加注），每步按「原理」「代码」「可视化」三栏给出全自包含 PyTorch/OpenCV/scikit-learn 定义与参数说明（零 `register_forward_hook`、零数组下标与跨模型歧义），并将主要输出严格收敛至单一 `Top-K 双语预测`（`outputNodeIds: ['predictions']`）内部堆叠 Grad-CAM 与决策依据。

#### Scenario: 查看各深度模型完整多 Stage 拓扑与自包含代码讲解
- **WHEN** 用户选择 `alexnet`、`vgg16`、`resnet18`、`mobilenet_v3_large` 或 `vit_b_16` 并运行，查看默认展开块（AlexNet 两段、VGG `Block 1/5`、ResNet `Stem`、`Layer 2.0` 投影捷径与 `Layer 4.1` 恒等捷径、MobileNetV3 `Bneck 5/15`、ViT `Encoder 1/12`）或展开折叠块及 `global-pool`/`classify-head`
- **THEN** 流程图真实呈现实架构拓扑，AlexNet 明确注记 2012 双卡分组与单路权重差异，ViT 汇聚仅描述 `encoder.ln(z)[:, 0]` CLS 提取；全模型默认产出 79/8/18/29/69/61 项真实激活图与 Grad-CAM；「代码」栏以 Python 语法高亮呈现自包含层定义且不含钩子或下标黑盒；`predictions` 主输出卡片内堆叠 Grad-CAM 对比图与设备耗时，支持点击候选类别切换对比

#### Scenario: 查看传统分类自包含讲解与多模型耗时对比
- **WHEN** 用户分别运行 `bow_svm`、`hog_svm`（方向能量与范数统计堆叠于 `HOG 方向能量图` 内）与 `lbp_color_tree`（5 步双分支并行 DAG），或先后切换不同模型
- **THEN** 每个传统算法节点在 `StepDetailPanel` 展示「原理（含 KaTeX 公式与参数说明）」「代码（与后端参数一致的自包含 OpenCV/scikit-learn 实现）」「可视化」三块与统一主题样式产物，`predictions` 主输出卡片内堆叠决策分数/决策路径、`timingMs` 与 Imagenette-10 说明，并在工具条与主输出卡片标出真实执行设备与耗时

#### Scenario: 首次查看传统模型的特征与分类决策
- **WHEN** 用户进入视觉词袋 SVM、HOG SVM 或 LBP 与颜色决策树
- **THEN** 特征构建与分类决策按独立职责展开，词袋可追踪 SIFT 和词频，HOG 可追踪特征与分类依据，纹理和颜色分支同时可见并共同进入拼接。候选类别与决策证据仍在同一主结果呈现

## ADDED Requirements

### Requirement: ViT 残差与激活来源一致
ViT 工作台 SHALL 区分图块投影、带位置编码的初始序列、第一次残差相加、第二次归一化与最终块输出。两条捷径、公式、示例和激活预览必须来自相同语义位置，保留既有分类输出和明细兼容性。

#### Scenario: 核查代表块与中间块
- **WHEN** 用户展开编码器 1、任一中间块与编码器 12，检查两条残差支路
- **THEN** 第一条捷径来自当前块输入，第一块输入已包含分类标记及位置编码。第二条捷径取第一次相加结果，第二次归一化仅供前馈路径。最终汇聚读取末端归一化的分类标记，空间预览说明只显示 196 个图块

#### Scenario: 查看旧记录或缺失的激活
- **WHEN** 当前记录只有卷积投影或第二次归一化的预览
- **THEN** 缺失的序列或残差预览明确标记不可用或需要重新运行，不以相邻层替代，不因展开阶段自动重跑
