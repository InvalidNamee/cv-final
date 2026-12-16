# image-classification Specification

## Purpose

为计算机视觉实验平台提供可在本机独立验收的多模型、可解释图像分类后端接口。调用方可以查询已接入模型与设备就绪状态，提交图像或已选视频帧并获得预处理统计、分阶段特征图摘要、Grad-CAM 显著性热力图以及中英双语分类预测。

## Requirements

### Requirement: 查询已接入分类模型与运行设备状态
后端 SHALL 提供 `GET /api/classify/models`，返回全部已接入分类模型的标识、名称、架构族、参数量、输入尺寸、权重配置及本地就绪状态，并返回本机推理运行时与可用设备探测结果。依赖或部分权重未就绪时 SHALL 仍正常返回状态快照而不报错，也不影响健康检查与经典图像处理接口。

#### Scenario: 查询三路线模型清单与设备探测结果
- **WHEN** 分类依赖与本地权重均已准备就绪且调用方请求 `GET /api/classify/models`
- **THEN** 服务返回 HTTP 200，列出 `resnet18`、`mobilenet_v3_large`、`vit_b_16` 三项完整模型元信息、各自 `weightReady=true` 与阶段清单，以及可用设备列表与首选运行设备

#### Scenario: 依赖或部分权重未就绪时仍返回可用状态
- **WHEN** 仅下载了部分模型权重或当前环境未安装分类依赖，调用方请求 `GET /api/classify/models`
- **THEN** 服务仍返回 HTTP 200，`runtimeAvailable` 或对应模型的 `weightReady` 准确标为 `false`，且健康检查与经典图像处理接口保持正常

### Requirement: 提交一张图像按模型执行本地分类
后端 SHALL 提供 `POST /api/classify`，复用 multipart 字段 `image`、`algorithm` 与 `params`，按 `algorithm` 分派到 `resnet18`、`mobilenet_v3_large` 或 `vit_b_16`。`params` SHALL 支持可选参数 `topK`（1–10 整数，默认 5）、`includeFeatureMaps`（布尔，默认 `true`）、`includeGradCam`（布尔，默认 `true`）及 `targetClassIndex`（0–999 整数，默认取首选类别），并拒绝未声明字段与非法取值。

#### Scenario: 选择三类模型分类图像或视频帧
- **WHEN** 调用方用 multipart 提交字段 `image`（JPEG、PNG 或视频帧 PNG）、有效 `algorithm`（三者之一）与合法 JSON 字符串 `params`
- **THEN** 服务解码单一图像并按对应模型执行本地推理，返回 HTTP 200 及结构化分类结果

#### Scenario: 默认参数与可选可视化开关及目标类别
- **WHEN** 调用方提交 `{}` 作为 `params`，或显式传入有效的 `topK`、`includeFeatureMaps`、`includeGradCam` 与 `targetClassIndex`
- **THEN** 默认返回 5 项预测并开启特征图与 Grad-CAM；显式传值时按指定开关与目标类别输出，并在 `params` 字段原样回显生效参数

### Requirement: 返回完整预处理明细与中英双语预测
成功分类响应 SHALL 返回解码输入尺寸、实际参与前向的 224×224 RGB 裁剪预览 PNG、归一化前后的 R/G/B 通道统计信息、按概率降序排列的中英双语预测结果（含类别索引、英文标签、中文标签、原始 logit 与全类别空间 Softmax 分数）以及分阶段耗时统计。

#### Scenario: 核对裁剪图与归一化前后统计
- **WHEN** 任一支持模型对非方形彩色图像完成分类
- **THEN** 响应中的 `preprocessing` 包含与本次前向完全同源的 224×224 裁剪 PNG Base64、张量形状、归一化参数，以及归一化前后各通道的最小值、最大值、均值与标准差

#### Scenario: 读取双语标签、原始分数与分阶段耗时
- **WHEN** 分类模型完成推理与后处理
- **THEN** `predictions` 中每项均包含 0–999 类别索引、非空英文 `label` 与中文 `labelZh`、有限实数 `logit` 与按降序排列的 0–1 区间 `score`，`timingMs` 给出解码、预处理、推理、可解释生成及总耗时

### Requirement: 返回分阶段中间特征图摘要
当 `includeFeatureMaps` 为 `true` 时，成功响应 SHALL 返回模型由浅入深 5 个关键空间阶段的激活特征图摘要（含阶段标识、说明、张量形状、激活统计、通道均值热力图 PNG、前 4 个强激活通道组成的 2×2 拼图 PNG 及其通道索引）以及全局池化或 CLS 特征向量摘要；`globalFeature` 摘要 SHALL 同时包含基于该全局向量真实数值计算的固定区间激活分桶分布 `activationBins` 与值域边界，以便流程图预览节点无需额外推算即可渲染真实分布图。当 `includeFeatureMaps` 为 `false` 时 SHALL 跳过该采集并返回 `null`。

#### Scenario: 开启特征图返回空间阶段热力图与通道拼图
- **WHEN** 调用方以 `includeFeatureMaps=true` 对 CNN 或 ViT 模型执行分类
- **THEN** 响应中的 `featureMaps.stages` 返回 5 个顺序阶段的真实尺寸与可解码的均值热力图、2×2 通道拼图 PNG，`globalFeature` 返回降维或池化向量的维度、范数统计以及非空的真实 `activationBins` 分布

#### Scenario: 关闭特征图开关跳过提取
- **WHEN** 调用方显式设置 `includeFeatureMaps=false`
- **THEN** 服务不返回阶段特征图明细，`featureMaps` 为 `null`，且单次推理总耗时不受特征图编码开销影响

### Requirement: 返回目标类别的 Grad-CAM 显著性热力图与叠加图
当 `includeGradCam` 为 `true` 时，成功响应 SHALL 基于目标类别相对模型末层空间特征的真实梯度，生成 224×224 彩色显著性热力图 PNG 与原裁剪图叠加 PNG，并标明计算所用的目标类别索引、中英标签、方法标识与目标层名称。当 `includeGradCam` 为 `false` 时 SHALL 跳过反向传播并返回 `null`。

#### Scenario: 默认对首选类别生成热力图与叠加图
- **WHEN** 调用方以 `includeGradCam=true` 且不传 `targetClassIndex` 完成一次分类
- **THEN** `gradCam` 以模型首选预测类别为目标生成可解码的 224×224 热力图与原图叠加图 PNG，并正确标注目标类别与对应空间层

#### Scenario: 指定目标类别或关闭 Grad-CAM
- **WHEN** 调用方传入合法的 `targetClassIndex`（与首选类别不同），或传入 `includeGradCam=false`
- **THEN** 传入特定类别时 `gradCam` 针对该指定类别重算梯度并返回对应的目标信息与热力图；关闭开关时跳过梯度反传并将 `gradCam` 设为 `null`

### Requirement: 自动选择实际可运行的推理设备
分类服务 SHALL 按 `cuda`、`mps`、`cpu` 的优先级自动探测并选择模型能够完整执行前向与可解释计算的实际设备，并在开启 PyTorch 隐式 MPS CPU 回退时跳过 MPS。成功响应的 `backend` SHALL 仅标记本次实际完成整套计算的有效设备。

#### Scenario: 按优先级选择可用加速设备
- **WHEN** CUDA 可用且能够执行当前模型，或 CUDA 不可用而 MPS 可用且未开启隐式回退
- **THEN** 服务在对应加速设备上执行完整前向及可解释计算，并将响应中的 `backend` 标记为 `cuda` 或 `mps`

#### Scenario: 加速设备不可用或兼容失败时完整回退
- **WHEN** 高优先级设备不可用或在推理、特征提取或梯度计算中发生可识别的设备兼容或显存错误
- **THEN** 服务按优先级顺序切换到下一可用设备，从模型前向起完整重跑本次推理（包含特征图与 Grad-CAM），且结果只标记最终实际完成的设备

### Requirement: 提供离线权重校验、演示样例与明确失败反馈
分类服务 MUST 仅从本地模型目录读取经 SHA-256 校验的预训练权重，请求路径 SHALL NOT 发起隐式网络下载；项目 SHALL 提供独立的权重下载校验工具与本地演示样例集，并对请求、模型及推理故障返回明确 HTTP 状态码与可读错误说明。

#### Scenario: 请求格式、参数或尺寸不符合契约
- **WHEN** 请求不是 multipart、缺少字段、`algorithm`/`params` 非法、图像无法解码，或上传体积超过 10 MiB、解码宽高超过 4096 像素或按短边 256 缩放后长边超过 8192 像素
- **THEN** 服务分别返回 HTTP 415、400 或 413 及包含 `detail` 的可读错误提示

#### Scenario: 分类依赖或本地权重未准备就绪
- **WHEN** 未安装分类依赖，或所选模型本地权重文件缺失、损坏或 SHA-256 校验失败
- **THEN** `POST /api/classify` 返回 HTTP 503 与可执行权重准备脚本的可操作提示，请求不触发联网下载，且准备就绪后重试即可恢复

#### Scenario: 推理过程发生不可恢复错误
- **WHEN** 发生与设备切换无关的模型前向、梯度或图像编码错误，或所有候选设备均无法完成推理
- **THEN** 服务返回 HTTP 500 与可读错误原因
