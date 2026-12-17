# feature-matching-stitching Specification

## Purpose

为「特征提取与匹配」工作台提供双图特征点检测、RANSAC 几何筛选、单应性矩阵估计与透视拼接融合能力，并开放可供本机联调和独立验收的双图后端接口。

## Requirements

### Requirement: 提供双图特征匹配与拼接样例及接口
后端 SHALL 提供内置双图样例清单接口 `GET /api/matching/samples` 与双图处理接口 `POST /api/matching/match`、`POST /api/matching/stitch`。内置双视角重叠样例 MUST 基于真实经典摄影与建筑图像（Public Domain / CC0）生成，不再使用合成几何图案，并在 `manifest.json` 注明来源与许可证。接口 SHALL 接收 `imageA`、`imageB` 两张 JPEG、PNG 或视频静态帧图像及合法参数配置，单张文件与解码宽高分别不超过 10 MiB 与 4096 像素。

#### Scenario: 查询内置双视角样例清单
- **WHEN** 调用方请求 `GET /api/matching/samples`
- **THEN** 服务返回 HTTP 200 及至少两组源自真实建筑与经典摄影图像的重叠视角样例（含标识、标题、说明与来源许可证）

#### Scenario: 提交双图与匹配拼接参数
- **WHEN** 调用方通过 multipart 提交内置真实经典双图或自定义 `imageA`、`imageB` 及有效 JSON 参数（支持 `sift` / `orb`、`ratioThreshold`、`ransacThreshold`、`maxMatches` 与 `blendMode`）
- **THEN** 服务按内容校验解码两张图像并返回 HTTP 200、有效匹配内点及融合结果，同时回显实际生效参数与各阶段耗时

#### Scenario: 双图请求或参数不合法
- **WHEN** 请求不是 multipart、缺少任一图像字段、参数超出允许范围、图像无法解码，或单图体积/尺寸超限
- **THEN** 服务分别返回 HTTP 415、400 或 413 与包含 `detail` 的明确错误提示

### Requirement: 返回分步特征匹配与单应性几何结果
`POST /api/matching/match` SHALL 提取两张图像的关键点并执行比率检验与 RANSAC 几何验证，返回双图关键点可视化、粗匹配与内点筛除对照图、匹配与内点统计及 3×3 单应性矩阵。有效匹配不足或矩阵退化时 SHALL 返回明确的可读提示。

#### Scenario: 查看匹配筛选与单应性矩阵
- **WHEN** 两张存在共同重叠视野的图像通过 `sift` 或 `orb` 完成匹配
- **THEN** 响应包含左右关键点数量与预览图、粗匹配总条数、RANSAC 内点数及内点率、全匹配与内点连线对照 PNG、3×3 单应性矩阵数值及 `backend="cpu"`

#### Scenario: 重叠区域过少或单应性退化
- **WHEN** 比率检验后有效匹配不足 4 对，或无法估计有效单应性矩阵
- **THEN** 接口不返回伪造拼接参数，而是返回 HTTP 422（或明确 400）状态与「有效匹配点不足，建议更换重叠视野图像或放宽筛选阈值」等可读提示

### Requirement: 生成受限尺寸的全景拼接与融合结果
`POST /api/matching/stitch` SHALL 基于单应性矩阵完成透视投影并执行重合区域混合（支持渐入渐出融合 `feather` 与均值融合 `average`），同时对变换后画布尺寸实施安全上限控制以防内存溢出。

#### Scenario: 完成双图透视拼接与融合
- **WHEN** 调用方提交两张视角重叠图像执行全景拼接
- **THEN** 响应返回单图匹配几何指标、右图透视变换中间图 PNG、最终拼接融合全景图 PNG 及最终全景图尺寸

#### Scenario: 极端投影导致全景画布超限
- **WHEN** 估计出的透视变换将角点投射至宽或高超过 4096 像素的画布范围
- **THEN** 服务拒绝分配超大画布并返回 HTTP 422（或明确 400）及「透视投影超出最大画布限制」可读提示

### Requirement: 提供单图 SIFT 尺度空间与 128 维描述子接口与拆步工作区
后端 SHALL 提供 `POST /api/matching/sift` 接口（复用单图大小与尺寸校验），按可调 `nfeatures`、`nOctaveLayers`、`contrastThreshold`、`edgeThreshold` 与 `sigma` 执行 SIFT 提取并返回灰度图、高斯与 DoG 尺度空间拼图、带尺度方向标注的关键点图及列表、128 维描述子预览与统计；前端将其作为 4 步单图 DAG 接入「角点与局部特征」小类。

#### Scenario: 提交单图计算 SIFT 尺度空间与 128 维描述子
- **WHEN** 调用方或前端单图 SIFT 工作区向 `POST /api/matching/sift` 提交合法图像及 SIFT 参数
- **THEN** 接口返回 HTTP 200 及灰度图、首组高斯与 DoG 金字塔拼图、Rich Keypoints 标注图与关键点清单、`[N, 128]` 描述子热力图与 L2 统计；前端 4 步工作区缓存单次请求响应，逐节点呈现含无歧义代码与 KaTeX 公式的三栏讲解，并在右侧控件显示全部 5 项参数说明

#### Scenario: 单图 SIFT 请求或参数不合法
- **WHEN** `POST /api/matching/sift` 收到非 multipart 请求、超限图像或越界参数
- **THEN** 服务分别返回 HTTP 415、400 或 413 与包含 `detail` 的明确错误提示

### Requirement: 在特征提取与匹配页提供双图交互工作区
「特征点匹配」（3 步 DAG）与「图像拼接」（5 步 2 阶段 DAG）SHALL 作为标准双输入 `PipelineDefinition` 注册于第 4 小类，由 `pythonBackendExecutor` 在统一 `PipelineWorkspace` 内执行并支持全量与单步运行。全部步骤均须提供含自包含无歧义 Python 代码、KaTeX 公式与可视化三栏讲解，并在右侧控件展示全部参数行内说明且将 3×3 矩阵与统计堆叠至内点主节点。

#### Scenario: 使用成对内置样例完成匹配与拼接
- **WHEN** 用户切换到「特征点匹配」或「图像拼接」并使用「运行全部」或连续点击「单步运行」
- **THEN** 无记忆时自动加载第一对内置样例，左侧不显示「就绪」或「需换素材」冗余提示且全部产物套用 `workbench.css` 样式；单步或全量运行仅发起一次等价后端推理，按「关键点提取 → 比率检验粗匹配 → RANSAC 单应性估计」（拼接模式下续接可折叠 Stage 1 +「透视变换 → 重叠区融合」）逐步点亮节点；右侧展示全部参数说明，详情面板提供无 `# 或` 歧义的自包含代码与原理公式，并将 3×3 单应性矩阵表与内点统计堆叠在「RANSAC 内外点与单应性矩阵」主节点内

#### Scenario: 后端未连接或双图匹配失败
- **WHEN** 本地后端未启动或双图缺少重叠匹配导致请求失败
- **THEN** 统一工作区的错误提示条与 `StepDetailPanel` 清楚显示后端不可达或匹配失败原因，并允许更换双图或在右侧控件调整阈值后重试
