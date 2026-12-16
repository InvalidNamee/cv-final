# Design

## Context

`frontend/src/workspace/pipeline/pipelineCanvas.ts` 当前以 800 余行手写逻辑承担拓扑排层、折线绕障和直角弯约束，再配合 DOM/CSS 伪斜切绘制层板。随着 ResNet-18（8 个残差块）、GoogLeNet（54 步/9 个 Inception 块）、MobileNetV3-Large、ViT-B/16 以及含阶段折叠的多分支传统流程加入，手写正交绕障在长跳跃边和折叠重连场景下持续暴露箭头方向与绕行异常，也无法表现通道数与空间尺寸 `(C, H, W)` 的立体缩放与紧贴压合。

本次重构聚焦前端渲染与图布局替换（详见 `proposal.md`），保持后端 Python/FastAPI 推理架构、HTTP 接口、`PipelineWorkspaceSession.vue` 对外状态编排、`OperationInspector.vue` 讲解展示与 `GlobalControls` 参数面板不变。

## Goals / Non-Goals

**Goals:**
- 使用成熟图布局库 `elkjs` 替代手写拓扑与正交路由计算，彻底消除跨层/多分支/折叠边界的箭头路径错误。
- 使用单一 `three`（Three.js）场景统一渲染全部三大分类算法，在深度学习模型中按 `(C, H, W)` 呈现 PlotNeuralNet 风格的 3D 半透明张量块、残差 `+` / 拼接 `‖` 符号与折叠多切片紧凑压合体，并在传统算法中以同场景 3D 薄板/语义体的右侧可见大面呈现真实处理纹理；默认视角下主干保持屏幕水平，算子落在连接线上。
- 保留清晰的同步 HTML/ARIA 叠加层与可预测的可访问性、主题 CSS 一致性及无 WebGL 环境测试降级。

**Non-Goals:**
- 不修改后端 OpenCV / PyTorch / torchvision / scikit-learn 算法实现与 CPU/GPU 设备调度逻辑（仍由后端 `/api/classification/run` 与 `/api/matching/*` 返回实际结果、`backend.resolvedDevice` 状态和激活统计）。
- 不新增独立于现有「原理 / 代码 / 可视化」与「主次产物堆叠」之外的新详情容器。
- 不将 Three.js 默认改为自由鼠标接管（避免破坏整页滚动体验与现有工作台交互习惯）。

## Decisions

### 1. 前后端分工与执行设备识别保持不变
- **前后端边界**：基础图像处理与局部特征主要运行于前端浏览器 OpenCV.js WASM；SIFT、双图匹配与全部图像分类运行于 Python FastAPI 后端（OpenCV-Python / scikit-learn / PyTorch + torchvision）。
- **设备选择与识别**：前端图引擎不参与推理设备决策，仅消费运行完成后的真实 `DataRef` 产物（包括张量 `shape`、`meanMapBase64`、图像像素缓冲与状态），实际执行设备选择与回退仍由 `BackendStatus`、`execution.ts` 与后端服务如实返回并展示，CPU 回退不会伪报为 GPU。

### 2. 图布局引擎选型：`elkjs` 替代手写分层路由
- **选择 `elkjs`（`elkjs/lib/elk.bundled.js`）**。
- **理由**：
  1. `layered` 算法提供 `elk.edgeRouting = 'ORTHOGONAL'` 与固定侧面端口，适合「水平向右流动、严格直角折线绕障」；折叠 Stage 作为单个节点进入布局，展开 Stage 的边框由成员坐标计算。
  2. `elk.bundled.js` 纯 JS 打包可直接运行在 Vite 浏览器与 Vitest jsdom 中，无需维护 Web Worker 资源路径或外部二进制。
- **主干约束**：布局前识别通向主要输出的最长依赖路径，为主干连接固定节点中心端口并提高 ELK 直线优先级；全部可见节点在同一布局图内计算，由 ELK 统一排布分支与正交避障。展开 Stage 的边框从成员包围范围生成，避免嵌套布局使主路径在模块边界处下折。双输入、分支和多输出仍按原依赖位于主干上下。
- **扁平图配置**：ELK 输入采用单层可见节点，折叠 Stage 作为普通节点参与布局，展开 Stage 不生成 ELK 子图；`stageBoxes` 在布局后由成员坐标反算。移除 `elk.hierarchyHandling: 'INCLUDE_CHILDREN'`，使配置与实际采用的扁平布局一致。
- **放弃的备选**：
  - `dagre` / `@dagrejs/dagre`：输出多为样条曲线中心点和粗略控点，对复合分组跨边界正交路由和长跳跃绕障支持弱，容易重蹈箭头穿透节点的覆辙。
  - 仅使用 Vue Flow 默认边：对“折叠压合后把多层紧贴成单个 3D 复合切片块 + 绿色 `+` 球体融合到同一立体坐标”的 PlotNeuralNet 视觉还原度不如“ELK 计算拓扑折点 + Three.js 统一渲染”。

### 3. 渲染架构：单场景 `three` WebGL + 同步 DOM/ARIA 透明叠加层
- **选择单 `THREE.WebGLRenderer` + 同步 HTML/ARIA 叠加层**。
- **架构分工**：
  - **`elkLayout.ts`**：输入 `PipelineProjection`、`collapsedStages` 与各节点的空间/张量尺寸，生成 `GraphSceneLayout`（包含全局逻辑坐标、阶段边框、压合块切片清单、节点精确 3D 盒子尺寸 `(w, h, d)` 以及所有连接线的正交 2D 折点列表）。主干中心端口与直线优先级在送入 ELK 前指定；普通算子使用小型连线锚点布局尺寸，保持 DAG 节点 ID、输入输出端口和依赖不变。
  - **`tensorSizing.ts`**：纯函数模块，负责把 `(C, H, W)` 映射为对数比例下的可读 3D 盒子尺寸（空间分辨率越大高度/纵深越高，通道越多厚度越宽）；对未运行但已有静态 `visual.shape` 的深度模型直接呈现 PlotNeuralNet 比例体态。图像薄板沿流程 x 方向使用较小厚度，在右侧 `+X` 的 `YZ` 面留出大面积，并按默认相机的右侧面投影比例补偿深度，使屏幕上的图像宽高比接近原图；同步调整布局占位与点击区域。语义色板沿用卷积/激活浅琥珀+橙条纹、池化/下采样珊瑚红、拼接/快捷浅蓝、分类/Softmax 蓝紫、残差 `+`/`‖` 绿球。
  - **`threeScene.ts`**：维护单一 `OrthographicCamera`（默认世界 x/y 分别投影到屏幕 x/y，配合容器水平滚动）；仅对层板、切片和右侧贴图面施加轻微几何斜切，使图片竖边平行于屏幕 y、横边向右上倾斜，而箭头仍沿屏幕 x 或 y；按 `GraphSceneLayout` 构建与增量同步 Three.js 网格：
    - 常规张量/特征体：带 `EdgesGeometry` 清晰轮廓线的半透明 `BoxGeometry` 与层板条纹；真实图像或热力图只映射到朝向流程右侧的 `+X` 大面，不在朝向观察者的 `+Z` 面重复贴图。纹理就绪时让该最外侧面写入深度缓冲，遮住其后的透明切片；移除纹理后恢复透明层级与语义色块。
    - 折叠压合 `Stage`：依内部步数生成多个紧贴并行排列的迷你切片盒子（模拟参考图中 `conv3`/`conv4`/`conv5` 的紧凑多切片条纹），对应代表产物单图或 2×2 拼图纹理贴在整个复合体右侧可见大面，顶部以强调色边框包裹。
    - 汇聚操作节点（`deep-micro-merge-2` / `deep-micro-concat-4`）：将 `+` 或 `‖` 立体符号置于汇合线的锚点；其他操作也采用小型语义符号。多条输入线共享符号中心锚点，多条输出线从同一锚点分叉；符号前后的同色短线在符号下连续，不生成额外的空白连接段。
    - 汇聚符号贴片朝向：沿 `DEFAULT_CAMERA_DIR` 将圆形贴片放在球体外侧（距球心略大于球半径），并将贴片法线从 `+Z` 转向 `DEFAULT_CAMERA_DIR`，使默认/复位视角下的贴片正向、居中且不被球面遮挡。
    - 算子标记不透明：普通 `op-badge`、`op-sphere` 汇聚球及其符号贴片采用 `opacity: 1`、`transparent: false` 的材质并正常参与深度测试与写入，避免连线透过标记。SVG/DOM 降级图中的算子标记同样采用不透明填充；张量与内部通道切片仍按各自语义呈现透明度。
    - 正交 3D 连线：沿 ELK 折点坐标构建同色、同深度的线段；仅指向数据产物的末段绘制 `ConeGeometry` 箭头，指向算子的输入线与跳跃线中段均不绘制箭头尖，形成单个「线段—算子符号—箭头」表达。SVG 降级图使用同一箭头判定与符号贯通线。
    - 贴图与按需渲染：仅在容器 resize、`refs`/`selected`/`cursor`/纹理加载或开启 `OrbitControls` 拖拽时触发 `requestRender()`，静态空闲不持续消耗帧率；切算法或卸载时遍历 `dispose()` 全部几何体、材质与纹理。复位视角恢复水平主干与右侧面可见的默认构图。
  - **同步 DOM/ARIA 叠加层（由 `PipelineGraph.vue` 渲染）**：在 WebGL Canvas 之上覆盖 `pointer-events` 精细控制的定位层，为每个数据节点与算子锚点提供真实 `button[data-node]` / `[data-operation]` / `[data-stage]`（保留完整键盘 Tab/Enter 聚焦、`aria-pressed`、`aria-label`、紧凑名称与状态色标以及展开/收起按钮）；算子文字与状态以不扩大主干水平间隔的紧凑标签呈现。无 WebGL 时用同一布局生成正交 SVG 连线与可选中算子符号，保持操作、分支与折叠行为一致。

### 4. 核心设计思想可视化、参数映射与主次堆叠
- **核心架构在 3D 拓扑中的直观体现**：
  - **ResNet-18**（[resnet18.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/algorithms/classification/resnet18.ts)）：8 个 BasicBlock 折叠态呈现双卷积切片压合体；展开后呈现主路径两层 Conv3×3 立体长方体与 ELK 绕行于下方/上方的恒等/`1×1 Downsample` 跳跃正交箭头，最终在绿色 `+` 残差合流球相加并输出到下一层。
  - **GoogLeNet (Inception v1)**（[googlenet.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/algorithms/classification/googlenet.ts)）：Stem 逐级缩小至 28×28、通道由 3 扩至 192；9 个 Inception 块折叠态呈紧凑多分支切片块，展开后四条并行分支清晰展示 1×1 bottleneck 薄片到 3×3/5×5 增厚体的尺度变化，并经正交折线汇入绿色 `‖` 通道拼接球（通道扩至最高 1024）。
  - **VGG-16 / AlexNet**（[vgg16.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/algorithms/classification/vgg16.ts)、[alexnet.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/algorithms/classification/alexnet.ts)）：连续同尺度卷积层与末尾 MaxPool 下采样在折叠态紧密压合为与参考图 `conv3`/`conv4`/`conv5` 高度一致的多条纹立体方块，后续接 FC 与 Softmax 蓝紫块。
  - **MobileNetV3-Large / ViT-B/16**（[mobilenetV3.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/algorithms/classification/mobilenetV3.ts)、[vit.ts](file:///Users/wangyafei/Projects/cv-final/frontend/src/algorithms/classification/vit.ts)）：分别突出倒残差「窄 -> 宽 -> SE 加权 -> 窄」厚度变化 + 跳跃 `+`，以及 ViT 197×768 Token 序列经 LN/MSA/MLP 双残差跳跃 `+` 合流。
  - **传统算法（基础 14 项 + 特征与匹配 10 项 + 传统分类 3 项）**：使用同一渲染管线。单图与双图输入/输出以保比例 3D 图像薄板显示；SIFT 高斯/DoG 尺度空间、Gabor 四方向滤波组、特征融合与直方图统计以各自语义 3D 块呈现，支持同样的折叠压合与展开。
- **参数与「原理」栏映射、主次产物堆叠**：保持既有 `PipelineDefinition` 与 `OperationInspector.vue`、`ClassificationPage`、`FeaturePage` 完全不变。每个可运行步骤的「原理」「代码」「可视化」三要素、所有右侧参数（如 `topK`、`targetClassIndex`、阈值/核大小）在对应步骤原理栏中的说明、以及 Grad-CAM / 统计表 / 决策路径等附加产物与主输出的堆叠方式均原样保留；3D 画布严格只将主输入/中间激活/主输出呈现为图上节点，不把 Grad-CAM 等附加产物拆成孤立 3D 主输出块。
- **静态尺寸与角色扩展**：在 `frontend/src/core/schema/pipeline.ts` 中为 `DataNode` 增加可选 `visual?: { shape?: readonly [number, number, number]; role?: NodeVisualRole }`，为 `OperationNode` 增加可选 `visualRole?: OperationVisualRole`。向后兼容所有既有算法与测试；若运行时产物携带实测 `shape` 或图像宽高，以运行时真实维度覆盖静态估算。

## Risks / Trade-offs

- **ELK 异步布局可能带来快速操作时的竞态** → `PipelineGraph.vue` 为每次 `elkLayout()` 调用分配单调递增的请求序号 `layoutToken`，仅采纳最新一次请求结果并丢弃过期回调；测试中提供等待布局稳定的辅助断言，避免时序抖动。
- **主干直线优先级可能影响分支避障或叠加层命中区域** → 对串行、残差和四分支布局分别检查不穿透、可点击及默认/复位视角的屏幕 y 对齐；层板几何斜切只改变节点网格，不改变 ELK 路径或屏幕正交箭头。
- **右侧面贴图的几何厚度不足或纹理方向颠倒** → 图像薄板把流程方向厚度与成像面宽度分开计算，按原图宽高比调整 `YZ` 面，并在运行前、运行后与折叠态用浏览器实测原图、热力图及拼图方向。
- **Three.js 增大前端打包体积** → 统一通过具名导入引入 `three` 核心类及 `OrbitControls`，并在 Vite 构建配置中允许将 `three` 与 `elkjs` 拆分为独立异步/vendor chunk，按需缓存且不影响首页初始渲染。
- **无 WebGL 环境（如 Vitest jsdom、受限无头浏览器）渲染异常** → `threeScene.ts` 使用显式上下文能力探测与安全回退，探测不到可用 WebGLRenderingContext 时跳过 WebGL 初始化并在 DOM 叠加层渲染正交 SVG 折线与节点卡片框，保证全部单元测试与基础交互不受影响。
- **与未归档变更 `add-pipeline-stage-folding` 并存** → 规划实施时在 `PipelineGraph.vue` 与单测层面整体演进取代 `pipelineCanvas.ts` / `StageThumbnail.vue` / `stageSchematic.ts`，保留 `Projection`、`collapsedStages` 与 `StepDetailPanel` 之间的既有契约，不破坏阶段折叠、单步进度与参数组联动。
