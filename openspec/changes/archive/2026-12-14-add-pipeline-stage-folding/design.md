# Design

## Context

动机见 [proposal.md](./proposal.md)。核心 Schema [pipeline.ts](../../../frontend/src/core/schema/pipeline.ts#L70-L81) 与解析校验 [resolve.ts](../../../frontend/src/core/pipeline/resolve.ts#L242-L263) 已预留嵌套 `Stage`（含 `inputNodeIds`、`outputNodeIds`、`dataNodeIds`、`operationNodeIds`、`defaultCollapsed`），但：
- [projection.ts](../../../frontend/src/core/pipeline/projection.ts) 仅把 `stage.name` 映射到操作节点，未输出阶段列表、跨阶段输入输出或可折叠标记；
- [pipelineCanvas.ts](../../../frontend/src/workspace/pipeline/pipelineCanvas.ts) 仅处理 `'data' | 'operation'` 两类画布节点，尚无 `'stage'` 折叠节点、展开态分组框包络及跨边界重路由；
- 除 `canny` 外，其余多步骤实验由 `pipelineBuilder.ts` 自动生成单一全流程 `flow` 阶段，或由 `classicExperiments.ts` 置空 `stages: []`。

### 前后端分工与执行后端
- **前后端分工**：本变更为纯前端视图投影与交互升级，不修改 [backend/](../../../backend/main.py) 接口，不改变核心 DAG 执行引擎（[engine.ts](../../../frontend/src/core/execution/engine.ts)）与 IndexedDB 缓存键。底层计算仍始终按完整的原子操作 DAG 调度。
- **算法库与执行后端**：经典算法与特征提取算法继续通过浏览器端 OpenCV.js 4.12 WASM（CPU）执行，工具条右侧持续标识「浏览器 CPU」，无回退或 GPU 路径改动。

## Goals / Non-Goals

**Goals:**
- 通过声明式 `Stage` 扩展与视图投影实现模块级折叠/展开，不侵入核心执行 engine 与缓存系统。
- 在展开态和折叠态均用醒目且协调的强调色与边框/徽标区分可折叠模块与普通节点。
- 为折叠模块提供双态缩略图（运行前 SVG 内部结构示意，运行后单图/2×2 拼图/迷你预览真实产物）。
- 完整保持既有正交连线规则（水平/竖直、不穿插非端点节点、箭头末段 `>= 14px`）与 `prefers-reduced-motion` 支持。

**Non-Goals:**
- 本轮暂不在 UI 上开放多层嵌套 `Stage` 的递归嵌套折叠（保留 Schema 兼容，第一阶段聚焦顶层可折叠模块）。
- 不把实验最终输出节点（`pipeline.outputNodeIds`）吸收入折叠模块，确保用户始终能在画布最右端直观看到最终结果切片。
- 不折叠隐藏右侧全局控件栏中的参数组。

## Decisions

### 1. Schema、校验与投影扩展
- **做法**：
  - 在 `core/schema/pipeline.ts` 的 `Stage` 接口中增加可选声明字段：`collapsible?: boolean`（显式声明是否允许在画布交互折叠；未设或 `false` 时如默认 `flow` 包装层不在画布渲染分组框）、`previewNodeIds?: readonly string[]`（用于指定运行后代表产物，最多取前 4 项支持 2×2 拼图）、`color?: string`（可选自定义强调色；未指定时按阶段序号从工作台强调色板分配）。
  - 在 `core/pipeline/resolve.ts` 的 `readStage` 中校验 `previewNodeIds` 均存在于 `dataNodes`，避免配置笔误。
  - 在 `algorithms/pipelineBuilder.ts` 的配置对象增加可选 `stages?: readonly Stage[]`（传入则使用自定义阶段划分，否则沿用原单阶段 `flow` 默认行为且不设 `collapsible`）。
  - 在 `core/pipeline/projection.ts` 新增 `ProjectedStage` 数组（`stages`），预计算：
    - `internalDataNodeIds`：`stage.dataNodeIds` 与全部内部操作输出的并集，但**排除 `pipeline.inputNodeIds` 与 `pipeline.outputNodeIds`**；
    - `externalInputs` / `externalOutputs`：跨越阶段边界的数据依赖；
    - `internalEdges` & `internalNodes`：用于运行前渲染轻量结构示意图的本地微缩拓扑。
- **备选**：完全靠 `defaultCollapsed` 推断可折叠性 → 不可行，因为诸如 `canny` 三个阶段默认展开但也必须可折叠，显式 `collapsible: true` 能将普通包裹阶段与交互模块清晰区分。

### 2. 折叠边界：收入中间产物，保留最终输出
- **做法**：折叠某个 `Stage` 时，其 `operationNodeIds` 与 `internalDataNodeIds` 在画布布局阶段隐藏，由一个 `kind: 'stage'` 画布节点替代（默认尺寸 `128×148`，为顶部阶段徽标、双态缩略图区和底部状态/进度栏留足空间）。所有进入/离开被吸收节点的边，全部重定向到该 `stage` 节点的输入/输出端口，并对其去重保留真实端口连线（同一源头向同一折叠模块多个子端口输入时，合并为单条端口边避免视觉叠线）。由于 `pipeline.outputNodeIds` 被排除出 `internalDataNodeIds`，最终输出（如 `canny` 的 `edges`、`histogram-equalization` 的 `equalized` 等）始终作为独立切片留在画布右侧。

### 3. 可折叠模块的明确视觉区分
- **展开态分组框（`CanvasStageBox`）**：`layoutPipeline(projection, collapsedStageIds)` 为每个处于展开态的 `collapsible` 阶段计算所有可见内部节点（含其非最终输出的内部数据节点）的外接矩形并外扩内边距（顶部留 `26px` 标题带），输出 `stageBoxes`。在 `PipelineGraph.vue` 中以低层 SVG/HTML 分组框渲染：使用阶段专属强调色（`--stage-accent`）虚线边框 + 浅色半透明底色，左上角显示彩色圆点、模块名称与 `{n} 步` 徽标，右上角提供「收起」图标按钮。
- **折叠态模块卡片**：使用加粗 2px 阶段强调色实线边框、左上角堆叠标签栏（「模块 · {n} 步」胶囊与强调色顶条）及两层偏移背景卡片表现「叠层块」视觉，与普通单步数据切片一目了然地区分；卡片右上角放置「展开」图标按钮。
- **画布顶栏快捷开关**：仅当 `projection.stages.some(s => s.collapsible)` 为真时，画布左上角或右上角显示轻量的「全部展开 / 全部收起」切换按钮组；短流程不渲染任何模块控制元素。

### 4. 双态模块缩略图（`stageSchematic.ts` + `StageThumbnail.vue`）
- **运行前（微缩拓扑模式）**：由纯函数 `buildStageSchematic(stage)` 基于阶段的 `internalNodes` 和 `internalEdges` 计算紧凑的归一化坐标（`viewBox="0 0 100 68"`），绘制小圆点（操作）与矩形片（数据）及连接路径——直觉区分串行链、四路并行或双分支结构。
- **运行后（代表产物模式）**：按 `stage.previewNodeIds`（若未声明则回退取 `stage.outputNodeIds` 中最靠后的可用产物）读取实际 `DataRef`：
  - 若存在 `ImageRenderer` 支持的图像类产物：
    - 1 张时：直接使用紧凑 `PipelineDataView`（`object-fit: cover` 铺满，无留白）；
    - 2–4 张时（如 `gabor-bank` 的 4 个方向响应 `response-0..3`）：以 CSS 2×2 网格平铺紧凑图像预览，每格展示清晰的方向纹理响应；
  - 若为非图像产物（如 `histogram-equalization` 的 `lookup` / `frequency`）：复用现有 `PipelineMiniPreview.vue` 绘制直方图/曲线/热力图；
  - 若尚未就绪或部分为空/报错：回退保留微缩拓扑图，并在底部进度/状态条提示真实状态。

### 5. `pipelineCanvas.ts` 重路由与冲突避免
- **做法**：`layoutPipeline(projection, collapsedStageIds?: ReadonlySet<string>)` 保持纯函数签名（未传或空集合时等价于全展开），确保既有布局单测 100% 兼容并新增折叠态专测：
  - 为包含在多个同层展开分组框中的相邻列适度预留边距（分组框外扩 + 最小列间间隙），并在生成正交路由前将分组框边界与节点包围盒一同计入避障检查，确保**折叠态与展开态连线均不穿越任何非端点节点或分组标题栏，末段长度保持 `>= 14px`**。

### 6. 工作台联动（详情、单步运行、右侧参数栏）
- **选中折叠模块**：`selection-store.ts` 支持 `selectedId` 为 `stage:<stageId>`（或 `stage.id`）。[StepDetailPanel.vue](../../../frontend/src/workspace/inspector/StepDetailPanel.vue) 识别到选中对象为阶段模块时，展示「模块摘要」卡片（阶段描述、子步骤按钮列表与各自就绪/下一步/失败状态，点击某子步骤触发 `expandStageAndSelect(stageId, operationId)`）以及模块的输入与代表输出实际产物视图。
- **单步运行保持折叠**：在 `PipelineWorkspaceSession.vue` 中推进单步时，若新完成或下一步游标位于当前仍折叠的模块内，`selection` 保持定位在该折叠模块（或同步显示内部进度 `已完成数/总步数`），不主动展开模块破坏画布视野。
- **多参数组联动高亮**：将 [InspectorSidebar.vue](../../../frontend/src/workspace/sidebar/InspectorSidebar.vue) 与 [GlobalControls.vue](../../../frontend/src/workspace/sidebar/GlobalControls.vue) 的单一 `selectedOperationId` 扩展为 `highlightedOperationIds: readonly string[]`；当选中折叠模块时，传入该模块所有 `operationNodeIds`，右侧栏为所有匹配的参数组添加 `.is-active` 高亮并将第一个匹配组 `scrollIntoView({ block: 'nearest' })`。

### 7. 首批 4 个算法的阶段定义
- **`canny`**（`algorithms/edge-detection/canny.ts`）：为既有 `preprocess`（2 步）、`gradient`（2 步）、`canny`（3 步）标记 `collapsible: true`，指定 `previewNodeIds`（`['smooth']`、`['magnitude']`、`['thinned', 'classes']`），均默认展开（`defaultCollapsed: false`）。
- **`gabor-bank`**（`algorithms/featureExperiments.ts`）：除 `to-gray` 与最终 `gabor-energy` 外，将 4 组 `gabor-kernel-0..3` + `gabor-filter-0..3` 划入 `Stage`「四方向 Gabor 滤波组」（`collapsible: true`, `defaultCollapsed: true`, `previewNodeIds: ['response-0', 'response-1', 'response-2', 'response-3']`）。
- **`feature-fusion`**（`algorithms/featureExperiments.ts`）：划分「灰度特征分支」（`compute-gray-frequency` + `normalize-gray`，`collapsible: true`, `defaultCollapsed: false`, `previewNodeIds: ['gray-normalized']`）与「梯度方向特征分支」（`sobel` + `polar` + `compute-angle-frequency` + `normalize-angle`，`collapsible: true`, `defaultCollapsed: true`, `previewNodeIds: ['magnitude', 'angle-normalized']`）。
- **`histogram-equalization`**（`algorithms/classicExperiments.ts`）：将 `gray-frequency`、`gray-cumulative`、`gray-scale`、`gray-quantize` 划入「直方图统计与映射构造」（`collapsible: true`, `defaultCollapsed: true`, `previewNodeIds: ['lookup']`），保持前序 `to-gray` 与后序 `gray-apply-lookup`、`output-frequency` 直观可见。

## Risks / Trade-offs

- **[Risk] `pipelineCanvas.ts` 展开态外接框计算导致同层不同阶段节点视觉交叠** → **Mitigation**：按所属可折叠阶段对每列内的操作与内部数据节点进行分组排序，保证同一阶段内节点在纵向上连续相邻；并在 `pipelineCanvas.test.ts` 中断言不同 `CanvasStageBox` 矩形互不重叠。
- **[Risk] 多节点并入单一 `stage` 卡片后，连线重定向引起多条边重合在同一点** → **Mitigation**：为 `stage` 节点的多个外部入边/出边按源/目标端口垂直均匀分配锚点偏移（类似多端口操作节点锚点分配），保持连线清晰分离且满足 `>= 14px` 末段约束。
- **[Risk] 双态缩略图在 2×2 拼图模式下频繁创建多个图像预览对象可能影响内存** → **Mitigation**：复用既有 `DataStore.preview()` 缓存机制与 `DataRef` 共享，切换展开/折叠状态不释放也不会触发任何 OpenCV 重新计算。
- **[Trade-off] 折叠状态按会话保存在当前工作台状态中，切回其他算法会按声明的 `defaultCollapsed` 初始化** → 保持简单可预测，暂不持久化到 IndexedDB，必要时后续可轻松挂载到 `workspace-store`。

## Migration Plan

1. 完成 Schema、校验、投影扩展及 4 个算法的阶段配置，验证 `tests/core/` 与 `tests/algorithms/` 全部通过。
2. 升级 `pipelineCanvas.ts` 折叠/展开重路由与分组框计算，验证全算法全折叠、部分折叠、全展开 3 种态的纯数据正交规则。
3. 实现双态缩略图与 `PipelineGraph.vue` 模块渲染及批量切换控件，验证组件单测。
4. 补全详情模块摘要、单步折叠进度与多参数组联动高亮，验证工作台测试。
5. 运行完整类型检查、生产构建、全部单元测试与本地浏览器多分辨率抽检。
- **回滚策略**：纯前端增量特性，若出现布局回归可直接 `git checkout` 回退本变更或将对应算法 `Stage.collapsible` 置为 `false` 即恢复原有平铺视图。
