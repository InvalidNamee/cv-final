## ADDED Requirements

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
工作台 SHALL 提供 `/experiments/classification` 页面（[ClassificationPage.vue](../../../../frontend/src/pages/ClassificationPage.vue)）并纳入主导航，复用统一 `PipelineWorkspace` 承载 3 组 9 种分类管线并支持单步运行。左侧列表仅保留简洁模型名及阻塞徽章（不展示「就绪」或「需换素材」）；深度模型统一移除 `生成特征图` 与 `生成 Grad-CAM` 开关（默认始终启用），右侧「全局控件」展示全部参数行内说明，全局套用 `workbench.css` 样式。

#### Scenario: 打开分类实验页并切换三大路线模型
- **WHEN** 用户从主导航或首页进入图像分类页面
- **THEN** 页面复用完整三栏 `PipelineWorkspace` 布局，左侧 PrimeVue `Tree` 按「传统分类方法」「经典 CNN」「现代架构」展示 9 种简洁模型名（仅当 `待准备` 或 `缺依赖` 时显示阻塞徽章），无记忆时自动加载首个演示样例；切换方法保留当前兼容素材；深度模型右侧仅暴露 `候选类别数 (topK)` 与 `Grad-CAM 目标类别 (targetClassIndex)` 并附带参数说明，全页面表格、代码块（含 Python 语法高亮）与列表均使用 `workbench.css` 样式

#### Scenario: 选取视频静止帧与内置分类样例
- **WHEN** 用户在分类页通过 `WorkspaceToolbar` 打开 `MediaPickerDialog` 选择内置后端分类样例、上传本地图片或从 MP4 截取当前帧
- **THEN** `useSampleStore` 更新当前输入并记忆选择，允许点击「运行全部」或「单步运行」执行拆步分类流程；当所选模型在后端未就绪（503）或后端离线时，在统一错误提示区展示清晰原因与本地准备指引并允许重新尝试

### Requirement: 全架构可折叠多阶段拓扑、自包含可读讲解与主次输出收敛
全部分类管线 SHALL 按各自完整真实架构建模为多 `Stage` 可折叠 DAG（含代表性默认展开块，AlexNet 保持单路 2 阶段并对 2012 双 GPU `groups=2` 与 `torchvision` 单路演化加注），每步按「原理」「代码」「可视化」三栏给出全自包含 PyTorch/OpenCV/scikit-learn 定义与参数说明（零 `register_forward_hook`、零数组下标与跨模型歧义），并将主要输出严格收敛至单一 `Top-K 双语预测`（`outputNodeIds: ['predictions']`）内部堆叠 Grad-CAM 与决策依据。

#### Scenario: 查看各深度模型完整多 Stage 拓扑与自包含代码讲解
- **WHEN** 用户选择 `alexnet`、`vgg16`、`resnet18`、`mobilenet_v3_large` 或 `vit_b_16` 并运行，查看默认展开块（如 AlexNet 两段、VGG `Block 1/5`、ResNet `Layer 2.0` 投影捷径与 `Layer 4.1` 恒等捷径、MobileNetV3 `Bneck 5/15`、ViT `Encoder 1/12`）或展开折叠块及 `global-pool`/`classify-head`
- **THEN** 流程图真实呈现实架构拓扑，AlexNet 明确注记 2012 双卡分组与单路权重差异，ViT 汇聚仅描述 `encoder.ln(z)[:, 0]` CLS 提取；全模型默认产出 79/8/18/29/69/61 项真实激活图与 Grad-CAM；「代码」栏以 Python 语法高亮呈现自包含层定义且不含钩子或下标黑盒；`predictions` 主输出卡片内堆叠 Grad-CAM 对比图与设备耗时，支持点击候选类别切换对比

#### Scenario: 查看传统分类自包含讲解与多模型耗时对比
- **WHEN** 用户分别运行 `bow_svm`、`hog_svm`（方向能量与范数统计堆叠于 `HOG 方向能量图` 内）与 `lbp_color_tree`（5 步双分支并行 DAG），或先后切换不同模型
- **THEN** 每个传统算法节点在 `StepDetailPanel` 展示「原理（含 KaTeX 公式与参数说明）」「代码（与后端参数一致的自包含 OpenCV/scikit-learn 实现）」「可视化」三块与统一主题样式产物，`predictions` 主输出卡片内堆叠决策分数/决策路径、`timingMs` 与 Imagenette-10 说明，并在工具条与主输出卡片标出真实执行设备与耗时
