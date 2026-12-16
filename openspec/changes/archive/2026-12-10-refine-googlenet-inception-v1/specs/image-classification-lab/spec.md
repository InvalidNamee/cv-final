## ADDED Requirements

### Requirement: GoogLeNet 后端采集完整 Inception v1 全链路中间特征
当对 `googlenet` 发起分类推理且开启 `includeFeatureMaps` 时，后端 SHALL 基于本地已校验的官方权重执行前向计算，并在 `featureMaps.detailNodes` 中完整返回 Stem 5 层、全部 9 个 Inception 模块（`3a`–`5b`）的 4 条并行分支与拼接输出以及两次下采样池化层（共 79 项中间激活特征），同时兼容返回既有 5 阶段 `stages` 并在结束后清除全部临时钩子与梯度。

#### Scenario: 开启特征图时返回 GoogLeNet 全 79 项微结构特征
- **WHEN** 客户端向 `POST /api/classify` 提交合法图像、`algorithm=googlenet` 与 `includeFeatureMaps=true`
- **THEN** 响应 `featureMaps.stages` 保持 5 项宏观阶段兼容结构，同时 `featureMaps.detailNodes` 包含 Stem（`conv1`、`maxpool1`、`conv2`、`conv3`、`maxpool2`）、9 个 Inception 块各 8 项（`b1`、`b2_reduce`、`b2_conv`、`b3_reduce`、`b3_conv`、`b4_pool`、`b4_proj`、`concat`）与 `maxpool3`/`maxpool4` 共 79 项有效形状、统计指标、均值热力图与高响应通道拼图，且无任何钩子或梯度残留

#### Scenario: 关闭特征图时不产生多余钩子捕获
- **WHEN** 客户端向 `POST /api/classify` 提交 `algorithm=googlenet` 与 `includeFeatureMaps=false`
- **THEN** 响应正常完成分类预测（及可选 Grad-CAM），`featureMaps` 为 `null`

### Requirement: GoogLeNet 前端呈现完整可折叠 9 块 Inception v1 拓扑
在图像分类工作台选择 `googlenet` 时，中央流程图 SHALL 完整呈现实质结构：可折叠 `Stem`（默认折叠）、9 个独立可折叠 4 分支 Inception 阶段（默认展开 `3a` 与 `5b`，其余 7 块默认折叠并支持单块与全部展开）、两次阶段间最大池化、全局平均池化与分类头，并将结果收敛至 `Top-K 双语预测` 主输出。工作台 SHALL 移除 `生成特征图` 与 `生成 Grad-CAM` 控件并默认始终生成两者。

#### Scenario: 默认查看 Inception 3a 高分辨率特征与 5b 末层多尺度融合
- **WHEN** 用户在 `/experiments/classification` 切换到 `GoogLeNet` 并运行流程
- **THEN** 右侧「全局控件」仅展示 `候选类别数`（`topK`）与 `Grad-CAM 目标类别`（`targetClassIndex`），不显示 `生成特征图` 或 `生成 Grad-CAM` 开关；画布仅发起一次后端推理即默认同时产出全部特征图与 Grad-CAM，`Stem` 与 `3b`–`5a` 显示为紧凑折叠卡片，`Inception 3a`（28×28）与 `Inception 5b`（7×7）默认展开展示 4 路并行分支 → `Concat`，所有连线正交无碰撞，唯一主输出 `Top-K 双语预测` 内部堆叠 Grad-CAM 归因对比

#### Scenario: 按块或一键展开其余 Inception 模块查看特征演变
- **WHEN** 用户点击任意折叠态 Inception 模块（如 `Inception 4a`）的展开按钮或工具条「全部展开」
- **THEN** 对应 Inception 块展开展示 4 路并行分支与 `Concat` 节点，点击任一分支或卷积节点即可在「可视化」栏直接显示该层真实尺寸激活热力图与 4 通道拼图

### Requirement: GoogLeNet 每步提供自包含原理与可读 PyTorch 层定义代码
GoogLeNet 流程图的每个可运行步骤 SHALL 按「原理」「代码」「可视化」三栏展示，使用统一工作台 CSS 样式；「原理」须清晰说明本层输入输出维度、核尺寸/步长/填充、瓶颈降维意义及全部前端暴露参数（`topK`、`targetClassIndex`），「代码」须直接给出自包含的标准 PyTorch 层定义与前向运算，严禁出现钩子抓包、不透明数组下标或跨模型歧义文案。

#### Scenario: 审查 Stem、分支卷积、4a/4d 与 avgpool 的原理和代码可读性
- **WHEN** 用户依次选中 GoogLeNet 中的 `conv1`、`inception3a` / `inception5b` 各分支、`inception4a` / `inception4d` 拼接点以及 `avgpool` 与分类头节点
- **THEN** 每步均在统一工作台样式下同时呈现「原理」「代码」「可视化」三栏：`conv1` 给出 `7×7, stride=2, padding=3` 与 `3→64` 计算说明及 `nn.Conv2d` 定义；Inception 分支直接写出对应 `nn.Conv2d` / `nn.MaxPool2d` 定义与瓶颈压缩数字（同时注记 `branch3` 原论文 `5×5` 与官方权重 `3×3` 实现差异，以及 `4a`/`4d` 训练期 `aux1`/`aux2` 旁路仅用于训练期辅助梯度）；`avgpool` 明确仅描述 `AdaptiveAvgPool2d((1, 1))` 与 Flatten（不含「或 ViT」与 `encoder.ln` 字样）；其它分类算法保持不变
