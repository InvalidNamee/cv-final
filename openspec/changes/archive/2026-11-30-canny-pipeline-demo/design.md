# Design

## Context

`ClassicWorkbench.vue` 按旧算法表渲染控件并调用 `/api/process`。`CvPipeline.vue` 是首页和工作台空状态共用的静态插图。已有 `MediaInput` 可提供图像或暂停视频帧。

## Goals / Non-Goals

**Goals**：定义可独立测试的 Pipeline 数据契约，用一页工作区跑通素材、节点选择、阈值与真实结果。

**Non-Goals**：通用 DAG 调度、节点编辑、插拔注册中心、多算法菜单、增量计算、缓存、历史和 GPU 执行留待后续。

## Decisions

### 数据与文件分区

| 位置 | 职责 |
| --- | --- |
| `frontend/src/core/schema/` | 纯 TypeScript 静态类型。定义 `Sample` 与资源引用、`SampleContract`、`Algorithm`、`PipelineDefinition`、`Stage`、`DataSchema`、`DataNode`、`OperationDefinition`、`OperationNode`、`Port`、`Edge`、`ParameterSpec` 和最小 `DataRef`、`DataInstance`。按职责合并小类型文件。 |
| `frontend/src/algorithms/edge-detection/canny.ts` | 唯一算法定义。声明一张静态图像的输入契约、阶段与节点引用、端口连线和 Canny 阈值默认值及约束。 |
| `frontend/src/executors/opencv/` | OpenCV.js 加载、预处理、梯度预览、边缘计算与输出适配。 |
| `frontend/src/workspace/` | 工具栏、流程、节点详情和页面级运行状态。图片展示复用同一组件，媒体选取复用 `features/media-input/`。 |
| `frontend/src/pages/` | 现有经典实验路由的薄页面入口。 |
| `frontend/tests/` | 前端测试目录。现有和新增的单测按被测模块放入 `app/`、`features/`、`algorithms/`、`executors/` 和 `workspace/`。 |

Vitest 从 `frontend/tests/` 发现测试。TypeScript 检查覆盖 `frontend/src/` 和 `frontend/tests/`。迁移时同步调整测试导入路径及 README 中的测试位置说明。

执行图的主线为「原图 → 灰度化 → 高斯平滑 → Canny → 边缘图」。平滑图另有一个 Sobel 梯度预览分支，输出横向梯度、纵向梯度、幅值和方向。数据节点与操作节点通过 ID 和端口连接。教学顺序为「灰度化 → 高斯平滑 → Sobel 梯度 → 非极大值抑制 → 双阈值分类 → 滞后连接 → 边缘图」。抑制、分类和连接用 Canny 阶段下可独立点选的讲解步骤表示，执行图用一个 Canny 操作节点承载库调用。

`OperationNode` 保存 `id`、`operationId`，以及可选的 `label` 和初始数值型 `parameterOverrides`。端口与参数定义由 `OperationDefinition` 提供，运行时值由工作区状态与运行快照持有。操作和讲解步骤可复用 `OperationPresentation`，包含可选说明、`formulas`（`label`、`latex`）和 `codeTemplates`（`label`、`language`、`source`）。展示代码是只读文本。Canny 调用示例使用当前阈值，结果标签使用本次运行的阈值快照。

阶段按声明顺序引用节点和讲解步骤，页面根据同一份定义渲染流程和详情。静态定义存描述和引用，每次运行保存输入标识、阈值快照与按节点 ID 关联的图像引用。

### 浏览器计算与运行状态

运行时从同源加载锁定版本、带来源和许可说明的 OpenCV.js 资源。使用 CPU/WASM，以 `cv.cvtColor` 和 `cv.GaussianBlur` 得到灰度图和平滑图。梯度预览在平滑图上调用 `cv.Sobel` 和 `cv.cartToPolar`，只对显示副本映射颜色与强度。最终边缘图由 `cv.Canny` 直接处理同一张平滑图，使用 3 × 3 Sobel 核和 L2 梯度。参考 [OpenCV.js Canny 文档](https://docs.opencv.org/4.13.0/d7/de1/tutorial_js_canny.html)。

直接编排本 Demo 的库调用，以定义中的节点 ID 关联结果。运行按钮提交同一处参数状态的快照。低、高阈值默认 50、150，要求整数且 `0 ≤ low < high ≤ 255`。阈值变更后可重跑，切换素材或参数时撤下旧结果，异步加载期间以最近一次有效请求为准。库加载失败、解码失败和运行失败通过页面反馈处理，允许重新运行。运行环境显示「浏览器 CPU」，后端健康检查只表示服务连接状态。操作结束或抛错时释放 OpenCV 矩阵，替换结果或离开页面时释放图像资源。

### 工作区与替换

保留 `/experiments/classic` 作为直接访问入口。工具栏提供素材、阈值和运行按钮。中央按教学顺序显示可点选步骤。共用详情区展示对应图像、公式、只读调用代码或原理网格。灰度图、平滑图和边缘图属于实际执行结果，梯度图标为「梯度教学预览」。

非极大值抑制使用带方向箭头的固定示例网格，显示沿梯度方向比较像素后的取舍。双阈值与滞后连接共享另一组固定示例，先区分强边缘、弱边缘、背景，再显示相连弱边缘保留、孤立弱边缘丢弃。网格明确标注「原理示意」，示例阈值独立标注。

运行成功后同屏保留原图与边缘图，节点详情按需切换。桌面沿用 1440 × 900 基准，窄屏按阅读顺序堆叠。控件优先使用已有 PrimeVue，步骤与选择交互使用普通 Vue 布局。

断开旧工作台和路由元数据对五算法前端模块的引用，移除旧工作台、专属控件、客户端处理封装和旧 `CvPipeline` 插图。首页、关于页和 README 指向真实的 Canny Demo，保留导航、TOC 与仓库入口。既有后端处理接口继续可用。当前交付以页面替换为界，后续逐步把课程其余算法接入。

## Risks / Trade-offs

- OpenCV.js 加载可能占用较长时间或失败。延迟到实验页加载并显示状态，验证资源从同源可用。
- 浏览器内大图计算会占用内存。沿用项目现有输入尺寸上限，单次只执行一份输入并释放临时矩阵和旧预览。
- 旧工作区的其他课程算法暂时失去浏览器入口。文档标明当前 Demo 边界与仍待接入的作业项。
