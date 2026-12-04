# Design

## Context

现有平台只有一个「经典图像处理」分类，复用通用 Pipeline 工作台：`Category` 以 `algorithmIds` 平铺算法，`Algorithm` 描述数据节点、操作节点和教学步骤，`OperationDefinition` 声明端口与参数，浏览器 OpenCV.js 执行器提供实现，渲染器与局部证据视图负责展示。经典页通过 `categoryId` 和 `algorithmId` 打开，素材与历史按分类保存。

本次变更只改前端。新页面同样使用 `PipelineWorkspace`，但把页面级 `Category` 视为 sidebar，并在其中增加二级小类分组：`Category` → `CategoryGroup`（小类）→ 算法叶子。素材契约、素材记忆和运行历史仍由页面级 `Category` 持有，`categoryId` 继续作为持久化作用域，避免迁移已有经典记录。后端现有 `/api/process` 与本工作台无关，本次不改后端。

浏览器 OpenCV.js 4.12 的能力边界已经实测：`cvtColor`、`normalize`、`medianBlur`、`equalizeHist`、`filter2D`、`Sobel`/`Laplacian`、`Canny`、`integral`、`connectedComponentsWithStats`、`cornerHarris`、`goodFeaturesToTrack`、`FastFeatureDetector`、`ORB`、`BFMatcher`、`kmeans`、`applyColorMap`、`hconcat` 可用；SIFT、SURF、HOG 的 `compute`、SVM/PCA/LDA/ICA、`getGaborKernel`、`createCLAHE` 不可用。因此 LBP、HOG、SIFT 及传统学习不实现。

## Goals / Non-Goals

**Goals:**

- 新增「基础图像处理」「特征提取与表示」两个工作台页面及页面级分类（sidebar），实验粒度与经典实验一致。
- 工作台数据从「分类 → 算法」扩展为「sidebar → 二级小类 → 算法叶子」；传入一个 sidebar 时左栏显示其全部二级小类并默认展开。
- 经典五实验共享现有定义注册到新分类，经典页行为和历史不受影响；经典页也包一层「经典图像处理」小类。
- 新增实验都展示实际中间产物、库调用、步骤讲解和同坐标证据。
- 传统学习与降维只提供占位页，明确标注未实现，不显示为可用实验。
- 保持浏览器 CPU 执行，不新增 npm/Python 依赖，不改后端 API。

**Non-Goals:**

- 不实现 LBP、HOG、SIFT、denseSIFT、SURF、Haar-like、Fisher Vector。
- 不实现 SVM、决策树、AdaBoost、Latent SVM、PCA/Eigenfaces、LDA/Fisherfaces、ICA。
- 不新增后端执行器、机器学习依赖或模型推理。
- 不重命名 `categoryId` 持久化字段，不迁移已有素材或历史记录。
- 不改变 Pipeline 的增量执行、缓存、历史恢复和素材契约。
- 不把传统学习占位页做成主导航中的可用实验分区。

## Decisions

### 1. 页面、sidebar 与二级小类

页面级 `Category` 视为 sidebar，并增加二级小类：

```ts
interface CategoryGroup {
  id: string
  name: string
  algorithmIds: readonly string[]  // 算法叶子
}

interface Category {
  id: string
  name: string
  description?: string
  sampleContract: SampleContract
  semanticTags: readonly string[]
  groups: readonly CategoryGroup[] // 二级小类
}
```

`Category` 保留 `algorithmIds` 作为所有分组并集的派生字段，供兼容性检查和旧调用方使用；二级小类 `groups` 是新的展示层级，算法叶子只挂在分组下。素材契约、素材记忆和运行历史仍由页面级 `Category` 持有，`categoryId` 继续作为持久化作用域；经典 `edge-detection` 保持不变，旧素材和历史记录可恢复。

新增两个路由 `/experiments/basic` 和 `/experiments/features`，分别注册 `basic-image-processing`、`feature-extraction` 分类，页面组件向 `PipelineWorkspace` 传入注册表、`categoryId`、默认算法和执行环境。分组如下：

- `basic-image-processing`：表示与归一化、平滑与增强、滤波与边缘、尺度与统计。
- `feature-extraction`：角点与局部特征、纹理与梯度、汇聚与聚类。
- `edge-detection`：经典图像处理（含现有五个实验）。

路由 `meta.title` 让导航自动出现两个新分区，`meta.experiment` 让首页卡片和关于页表格自动列出方法。经典页 `/experiments/classic` 的地址和 `categoryId` 不变。

替代方案：新增独立的 `Sidebar` 类型并重命名 `categoryId`。放弃，用户确认保留 `Category` 命名和现有持久化标识，减少兼容与规范迁移成本。

### 2. 共享经典定义

经典五实验继续使用现有 `Algorithm` 对象和算法 ID。经典分类 `edge-detection` 增加一个 `classic` 分组（名称「经典图像处理」）容纳现有五个实验；两个新分类在对应小类中直接引用相同算法 ID，不复制定义。素材和历史记录本来按 `categoryId` 隔离，因此同一算法在不同页面有独立的最近素材和运行历史。

替代方案：复制五份新 ID 的配置。放弃，避免两套流程定义随参数、讲解或目标产物演进而漂移；共享定义也符合用户已确认的方案。

### 3. 算法栏按 sidebar 显示二级小类并默认展开

`PipelineWorkspaceSession` 目前把注册表中的所有分类作为顶层节点。改为：

- 页面传入 `categoryId` 时，左栏只显示该 sidebar；顶层节点是该 sidebar 的全部二级小类，不再重复显示分类根节点。
- 每个小类节点不可选中，其下算法作为可选中叶子；所有小类默认展开，用户可以手动折叠。
- 页面或 `categoryId` 改变时重新初始化为全部展开，避免沿用上一页面的折叠状态。
- 未传 `categoryId` 时仍可显示完整注册表，层级为分类 → 小类 → 算法，分组同样默认展开。
- 算法选中键包含分类、分组和算法，避免同一算法出现在多个分组时冲突；切换算法仍以 `categoryId` 作为素材和历史作用域。

替代方案：即使传入 sidebar 也保留分类根节点，展开后再点小类。放弃，页面本身已经是该 sidebar，重复根节点只增加一次点击和视觉噪音。另一个替代方案是继续平铺算法列表。放弃，无法表达二级小类和默认展开的层级结构。

### 4. 执行位置与识别

所有新实验在浏览器 CPU 上执行，使用 OpenCV.js 4.12，执行环境仍为 `opencv-wasm`，结果中显示「浏览器 CPU」。不调用后端、不启用 GPU，也没有后端回退路径；OpenCV.js 加载或计算失败时沿用现有提示和重试，不把旧结果当成本次结果。执行环境由注册表和运行记录识别，便于从界面定位到具体实现。

替代方案：为缺失算法新增后端执行器。本次明确不做，避免引入 Python 机器学习依赖和远程执行层；这属于后续独立变更。

### 5. 新算子与库调用

尽量复用现有算子（灰度化、高斯、`apply-kernel`、`quantize-image`、灰度频数/累计/缩放/量化/查表、Sobel、幅值方向、非极大值抑制、双阈值、滞后连接、FAST 系列）。新增算子及其库调用：

- 颜色空间：`cv.cvtColor`（RGBA→RGB→灰度/HSV）与 `cv.split`。
- 灰度归一化：`cv.minMaxLoc` 求实际范围，`convertTo` 完成线性拉伸。
- 几何归一化：`cv.getRotationMatrix2D` + `cv.warpAffine`。
- 中值滤波：`cv.medianBlur`；产物元数据保存实际核大小，邻域排序证据按实际的 3×3、5×5 或 7×7 输入窗口读取本次输入和输出，历史恢复沿用产物参数。
- 对比度调整：`cv.convertScaleAbs`；前后分布复用 `gray-frequency`。
- 边缘与导数响应：Roberts、Prewitt、Sobel、Laplacian、Kirsch 使用常量核 + `cv.filter2D`；显示时取绝对值并饱和。
- LoG/DoG：LoG 用 `cv.GaussianBlur` + `cv.Laplacian`，DoG 用两次 `cv.GaussianBlur` + `cv.subtract`，不手写卷积核。
- Gabor：浏览器没有 `cv.getGaborKernel`，按公式生成核系数，再用 `cv.filter2D` 滤波。基础页的「Gabor 增强」使用选定方向的单个响应；特征页的「Gabor 滤波器组」取 4 个方向并展示各方向响应与能量（`cv.multiply`/`cv.add` 组合）。这是对库缺失的最小补充，界面和文档明确标注。
- 积分图：`cv.integral`；矩形和由积分图的实际值计算。
- 连通域：`cv.threshold`（二值化）+ `cv.connectedComponentsWithStats` + `cv.applyColorMap` 显示标签。
- Harris：`cv.cornerHarris` 生成响应，`cv.goodFeaturesToTrack(useHarrisDetector=true)` 选点，二者绑定同一个算法级 k 参数，复用 FAST 的标记算子。
- ORB：`cv.ORB.detectAndCompute`，关键点保存为 N×4 矩阵（x、y、尺寸、方向），描述子保存为 N×32 矩阵；标记用 `cv.circle`/`cv.line`，不依赖不可用的 `cv.KeyPoint` 构造器。
- K-Means：将采样像素组织为特征矩阵，调用 `cv.kmeans`，用中心颜色映射回量化图；中心/标签来自库结果。
- 视觉词袋：ORB 描述子转 `CV_32F` 后用 `cv.kmeans` 建词典，`BFMatcher` 按欧氏距离分配到最近中心，保存每个描述子的词编号并累计词频。分配表的每行对应一个描述子，零描述子时显示有效空表且可保存恢复。ORB 是二值描述子，这里用欧氏 K-Means 做教学演示，界面标注该简化。
- 特征融合：两个直方图分别经 `cv.normalize(NORM_L1)` 归一化后用 `cv.hconcat` 拼接，展示原始频数、归一化源向量和结果向量。零向量保持为零。

显示与证据约定：边缘和 Gabor 最终显示使用 `cv.convertScaleAbs`，保留原始有符号响应，经典卷积仍沿用原来的截断转换。Gabor 局部证据与 `filter2D` 统一使用 REFLECT_101 边界。积分图只对预览归一化到 0–255，原始整数积分值不变。改变产物语义或参数绑定的流程更新版本，防止把旧历史恢复成修复后的结果；中值算子版本同时更新，避免复用缺少核参数的旧缓存。

### 6. 数据视图与证据

复用现有 `ImageRenderer`、`NumericArtifact`、`PixelEvidence`。新增少量能力：

- 描述子矩阵：注册 `descriptor` 数据模式，使用现有 matrix/heatmap 视图。
- ORB 关键点：`keypoints` 模式增加 N×4 布局，表格显示坐标、尺寸、方向。
- 连通域着色：优先用 `cv.applyColorMap` 生成实际着色图；若颜色不适合教学，再增加一个只负责显示的标签色块渲染器。
- 新增局部证据种类：中值邻域、积分矩形、Harris 邻域、ORB 描述子、Gabor 窗口。卷积/边缘继续复用现有卷积证据。

替代方案：为每个实验单独写渲染组件。放弃，优先复用现有视图，减少维护面。

### 7. 参数控件

新增一个 `select` 参数控件（PrimeVue Select），用于 5 个以上选项的核类型选择；2–4 个选项继续使用现有 SelectButton，数字参数继续使用 NumberParameter。不改变参数快照和绑定机制。

### 8. 占位页

传统学习与降维使用一个独立静态页面，路由 `/experiments/traditional`，不设置 `meta.title`，因此不进入主导航、首页可用实验卡片和关于页可用方法表。特征页和关于页提供带「占位/未实现」标识的链接。页面只列方法清单、未实现原因和后续需要的后端/机器学习条件，不提供运行控件。

替代方案：把占位内容做成第三个主导航项。放弃，用户要求导航新增两个实验入口，占位页不应被误认为可用分区。

### 9. 内置素材与文档

在现有样例之外补充 1–3 张小型图像（纹理丰富、低对比度、带结构），用于 ORB、Gabor、BoW、Harris 等实验；沿用现有图像上传限制和样例契约。首页使用步骤改为通用表述，关于页自动列出新实验并补充未实现方法说明，README 更新目录与运行说明。

### 10. 测试

- 每个新算子：使用固定输入验证实际数值、尺寸、类型、边界和空结果。
- 每个新算法：验证定义可解析、步骤/连线/参数绑定完整。
- 执行器：验证 ORB 零关键点、Harris 空点、连通域单区域、Gabor 多方向、K-Means 空输入等边界。
- 页面：验证两个新页面可切换实验、对应 sidebar 的全部小类默认展开且归属正确、经典页不受影响。
- 导航/首页/关于：验证新入口、占位页链接和未实现标注。
- 交付前运行 `npm run test` 和 `npm run build`，并在本机浏览器逐页验收。

## Risks / Trade-offs

- [OpenCV.js 缺少 LBP/HOG/SIFT 等] → 在页面和文档中明确标注未实现，不提供假结果；后续可用后端执行器补齐。
- [Gabor 核为公式生成] → 只有核系数生成是自写代码，滤波仍由 `cv.filter2D` 完成；在步骤说明和 README 标注，避免被误认为完整手写算子。
- [ORB 二值描述子用欧氏 K-Means 做词袋] → 作为教学演示标注简化；需要严格二值量化时再引入后端 SIFT/专用实现。
- [共享定义跨分类和小类] → 依赖 `categoryId` 隔离素材和历史；`Category.groups` 只是展示分组，算法仍以同一 ID 注册，用现有 journal 过滤逻辑和新增测试验证，不改变缓存键。
- [小类默认展开导致左栏较长] → 每个页面控制在 3–4 个小类，用户可手动折叠；不提供搜索，保持与现有工作台一致。
- [新实验数量多，页面和证据视图变重] → 复用现有算子/视图，按实验分批实现和测试；不引入额外工程封装。
- [新增样例增加仓库体积] → 使用小尺寸 PNG/JPEG，不新增视频。
- [浏览器 CPU 是唯一执行后端] → 与本轮范围一致；失败不静默回退，保留重试提示。后端分工不变，新的工作台页面不调用 `/api/process`。

## Migration Plan

- 纯增量：新增路由、sidebar 分类、二级小类、算法、算子、渲染能力、样例和文案；`Category` 增加 `groups`，但不修改经典算法 ID、`categoryId` 素材键或历史记录格式。
- 回滚：移除新增路由/注册和样例即可；经典页与既有数据不受影响，无数据库或后端迁移。
- 验证：前端单测、类型检查、生产构建；本机浏览器逐页运行新实验并刷新恢复历史。

## Open Questions

- 无。Gabor 方向数量、样例具体图片和新证据视图的排版可在实现时按实际效果微调，不改变规范和任务拆分。
