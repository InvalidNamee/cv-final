# image-classification-lab Specification

## Purpose

让用户在同一工作台中比较传统分类方法与深度网络如何从图像特征得到分类结果。用户可选取图像或视频帧，逐步查看算法原理、示例代码和实际中间产物，展开网络分支追踪特征变化，并结合决策分数、决策树路径或 Grad-CAM 热力图理解模型的预测依据。

## Requirements

### Requirement: GoogLeNet 后端采集完整 Inception v1 全链路中间特征
当对 `googlenet` 发起分类推理且开启 `includeFeatureMaps` 时，后端 SHALL 基于本地已校验的官方权重执行前向计算，并在 `featureMaps.detailNodes` 中完整返回 Stem 5 层、全部 9 个 Inception 模块（`3a`–`5b`）的 4 条并行分支与拼接输出以及两次下采样池化层（共 79 项中间激活特征），同时兼容返回既有 5 阶段 `stages` 并在结束后清除全部临时钩子与梯度。

#### Scenario: 开启特征图时返回 GoogLeNet 全 79 项微结构特征
- **WHEN** 客户端向 `POST /api/classify` 提交合法图像、`algorithm=googlenet` 与 `includeFeatureMaps=true`
- **THEN** 响应 `featureMaps.stages` 保持 5 项宏观阶段兼容结构，同时 `featureMaps.detailNodes` 包含 Stem（`conv1`、`maxpool1`、`conv2`、`conv3`、`maxpool2`）、9 个 Inception 块各 8 项（`b1`、`b2_reduce`、`b2_conv`、`b3_reduce`、`b3_conv`、`b4_pool`、`b4_proj`、`concat`）与 `maxpool3`/`maxpool4` 共 79 项有效形状、统计指标、均值热力图与高响应通道拼图，且无任何钩子或梯度残留

#### Scenario: 关闭特征图时不产生多余钩子捕获
- **WHEN** 客户端向 `POST /api/classify` 提交 `algorithm=googlenet` 与 `includeFeatureMaps=false`
- **THEN** 响应正常完成分类预测（及可选 Grad-CAM），`featureMaps` 为 `null`

### Requirement: GoogLeNet 前端呈现完整可折叠 9 块 Inception v1 拓扑
在图像分类工作台选择 `googlenet` 时，中央流程图 SHALL 完整呈现实质结构：可折叠 `Stem`（默认展开）、9 个独立可折叠 4 分支 Inception 阶段（默认展开 `3a` 与 `5b`，其余 7 块默认折叠并支持单块与全部展开）、两次阶段间最大池化、全局平均池化与分类头，并将结果收敛至 `Top-K 双语预测` 主输出。工作台 SHALL 移除 `生成特征图` 与 `生成 Grad-CAM` 控件并默认始终生成两者。

#### Scenario: 默认查看 Inception 3a 高分辨率特征与 5b 末层多尺度融合
- **WHEN** 用户在 `/experiments/classification` 切换到 `GoogLeNet` 并运行流程
- **THEN** 右侧「全局控件」仅展示 `候选类别数`（`topK`）与 `Grad-CAM 目标类别`（`targetClassIndex`），不显示 `生成特征图` 或 `生成 Grad-CAM` 开关；画布仅发起一次后端推理即默认同时产出全部特征图与 Grad-CAM，`Stem` 完整展开，`3b`–`5a` 显示为紧凑折叠卡片，`Inception 3a`（28×28）与 `Inception 5b`（7×7）默认展开展示 4 路并行分支 → `Concat`，所有连线正交无碰撞，唯一主输出 `Top-K 双语预测` 内部堆叠 Grad-CAM 归因对比

#### Scenario: 按块或一键展开其余 Inception 模块查看特征演变
- **WHEN** 用户点击任意折叠态 Inception 模块（如 `Inception 4a`）的展开按钮或工具条「全部展开」
- **THEN** 对应 Inception 块展开展示 4 路并行分支与 `Concat` 节点，点击任一分支或卷积节点即可在「可视化」栏直接显示该层真实尺寸激活热力图与 4 通道拼图

### Requirement: GoogLeNet 每步提供自包含原理与可读 PyTorch 层定义代码
GoogLeNet 流程图的每个可运行步骤 SHALL 按「原理」「代码」「可视化」三栏展示，使用统一工作台 CSS 样式；「原理」须清晰说明本层输入输出维度、核尺寸/步长/填充、瓶颈降维意义及全部前端暴露参数（`topK`、`targetClassIndex`），「代码」须直接给出自包含的标准 PyTorch 层定义与前向运算，严禁出现钩子抓包、不透明数组下标或跨模型歧义文案。

#### Scenario: 审查 Stem、分支卷积、4a/4d 与 avgpool 的原理和代码可读性
- **WHEN** 用户依次选中 GoogLeNet 中的 `conv1`、`inception3a` / `inception5b` 各分支、`inception4a` / `inception4d` 拼接点以及 `avgpool` 与分类头节点
- **THEN** 每步均在统一工作台样式下同时呈现「原理」「代码」「可视化」三栏：`conv1` 给出 `7×7, stride=2, padding=3` 与 `3→64` 计算说明及 `nn.Conv2d` 定义；Inception 分支直接写出对应 `nn.Conv2d` / `nn.MaxPool2d` 定义与瓶颈压缩数字（同时注记 `branch3` 原论文 `5×5` 与官方权重 `3×3` 实现差异，以及 `4a`/`4d` 训练期 `aux1`/`aux2` 旁路仅用于训练期辅助梯度）；`avgpool` 明确仅描述 `AdaptiveAvgPool2d((1, 1))` 与 Flatten（不含「或 ViT」与 `encoder.ln` 字样）；其它分类算法保持不变

### Requirement: 扩展分类后端支持经典深度网络与传统非神经网络方法
`GET /api/classify/models` 与 `POST /api/classify` SHALL 统一纳管三大路线共 9 种方法，返回技术范式与标签空间并校验本地模型资产。深度推理开启 `includeFeatureMaps` 时，`featureMaps` 除兼容原有 5 阶段 `stages` 外，SHALL 在 `detailNodes` 中返回全架构子模块特征（`alexnet` 8 项、`vgg16` 18 项、`resnet18` 29 项、`mobilenet_v3_large` 69 项、`vit_b_16` 61 项，及已归档 `googlenet` 79 项），并在结束后清除全部钩子。

#### Scenario: 查询全部 9 种分类方法与就绪状态
- **WHEN** 调用方请求 `GET /api/classify/models`
- **THEN** 服务返回 HTTP 200，按范式完整列出 9 项方法及其分组、参数量、输入尺寸、标签空间、权重或资产本地就绪状态 `weightReady`，部分重型 CNN 未下载时不阻塞传统模型或已就绪模型

#### Scenario: 调度经典与现代深度网络并返回全架构特征图
- **WHEN** 调用方在 `POST /api/classify` 传入 `algorithm` 为 `alexnet`、`vgg16`、`resnet18`、`mobilenet_v3_large` 或 `vit_b_16` 并开启 `includeFeatureMaps=true`
- **THEN** 服务按官方预处理与真实设备完成推理，在保留 5 项 `stages` 的同时返回完整覆盖各层/各残差块/各编码块的 `detailNodes` 统计与热力图，且无任何钩子或梯度残留

#### Scenario: 请求路径严格保持离线与独立模型准备工具
- **WHEN** 任一经典 CNN 权重或传统序列化模型文件缺失、损坏或校验不匹配
- **THEN** 分类请求返回 HTTP 503 并提示本地准备命令，不发起联网下载；独立准备工具支持按默认常用组或全量校验并落盘

### Requirement: 返回传统分类方法的手工特征与决策依据
对于 `bow_svm`、`hog_svm` 和 `lbp_color_tree`，分类后端 SHALL 基于 Imagenette-320（10 类真实图像数据集）离线拟合的本地序列化模型执行 CPU 推理，并返回步骤 1 标准化预处理预览图（`resizedImageBase64` 与 `hog_svm` 灰度图 `grayImageBase64`）、手工特征可视化、分布向量、各类决策分数或决策路径与中英预测结果。

#### Scenario: 运行视觉词袋 SVM（BoW + SVM）
- **WHEN** 调用方选择 `bow_svm` 提交分类图像
- **THEN** 响应标明 `paradigm="traditional"`、`labelSpace="imagenette-10"` 与 `backend="cpu"`，返回预测排行、各类决策分数以及包含 128×128 标准化预览图 `resizedImageBase64`、关键点标记图与视觉词频直方图的 `traditionalArtifacts`

#### Scenario: 运行 HOG + SVM 与颜色纹理决策树
- **WHEN** 调用方分别选择 `hog_svm` 或 `lbp_color_tree` 提交图像
- **THEN** `hog_svm` 返回 128×128 标准化图与灰度图 `grayImageBase64`、HOG 方向特征可视化与 SVM 决策分数；`lbp_color_tree` 返回标准化预览、LBP 纹理图、直方图统计及决策树分类依据；两者均将 `featureMaps` 与 `gradCam` 设为 `null`

### Requirement: 提供独立的图像分类前端工作台
工作台 SHALL 提供 `/experiments/classification` 页面（[ClassificationPage.vue](../../../frontend/src/pages/ClassificationPage.vue)）并纳入主导航，复用统一 `PipelineWorkspace` 承载 3 组 9 种分类管线并支持单步运行。左侧列表仅保留简洁模型名及阻塞徽章（不展示「就绪」或「需换素材」）；深度模型统一移除 `生成特征图` 与 `生成 Grad-CAM` 开关（默认始终启用），右侧「全局控件」展示全部参数行内说明，全局套用 `workbench.css` 样式。

#### Scenario: 打开分类实验页并切换三大路线模型
- **WHEN** 用户从主导航或首页进入图像分类页面
- **THEN** 页面复用完整三栏 `PipelineWorkspace` 布局，左侧 PrimeVue `Tree` 按「传统分类方法」「经典 CNN」「现代架构」展示 9 种简洁模型名（仅当 `待准备` 或 `缺依赖` 时显示阻塞徽章），无记忆时自动加载首个演示样例；切换方法保留当前兼容素材；深度模型右侧仅暴露 `候选类别数 (topK)` 与 `Grad-CAM 目标类别 (targetClassIndex)` 并附带参数说明，全页面表格、代码块（含 Python 语法高亮）与列表均使用 `workbench.css` 样式

#### Scenario: 选取视频静止帧与内置分类样例
- **WHEN** 用户在分类页通过 `WorkspaceToolbar` 打开 `MediaPickerDialog` 选择内置后端分类样例、上传本地图片或从 MP4 截取当前帧
- **THEN** `useSampleStore` 更新当前输入并记忆选择，允许点击「运行全部」或「单步运行」执行拆步分类流程；当所选模型在后端未就绪（503）或后端离线时，在统一错误提示区展示清晰原因与本地准备指引并允许重新尝试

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

### Requirement: ViT 残差与激活来源一致
ViT 工作台 SHALL 区分图块投影、带位置编码的初始序列、第一次残差相加、第二次归一化与最终块输出。两条捷径、公式、示例和激活预览必须来自相同语义位置，保留既有分类输出和明细兼容性。

#### Scenario: 核查代表块与中间块
- **WHEN** 用户展开编码器 1、任一中间块与编码器 12，检查两条残差支路
- **THEN** 第一条捷径来自当前块输入，第一块输入已包含分类标记及位置编码。第二条捷径取第一次相加结果，第二次归一化仅供前馈路径。最终汇聚读取末端归一化的分类标记，空间预览说明只显示 196 个图块

#### Scenario: 查看旧记录或缺失的激活
- **WHEN** 当前记录只有卷积投影或第二次归一化的预览
- **THEN** 缺失的序列或残差预览明确标记不可用或需要重新运行，不以相邻层替代，不因展开阶段自动重跑
