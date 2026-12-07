# Design

## Context

动机见 [proposal.md](./proposal.md)。与本变更相关的现状：

- [PipelineWorkspace.vue](../../../frontend/src/workspace/PipelineWorkspace.vue) 用 `:key="context"` 包裹整个 `PipelineWorkspaceSession`。切换算法时整个会话（包括算法栏、右侧栏和它们的 `libraryOpen` / `inspectorOpen` / `expandedGroups` 状态）被卸载重建，这是算法栏闪烁和折叠状态丢失的原因。
- [pipelineCanvas.ts](../../../frontend/src/workspace/pipeline/pipelineCanvas.ts) 对每一列做竖直居中（`y = -columnHeight / 2`）。列内节点数不同时，链式节点的锚点 y 不一致，于是产生「水平 → 竖直 → 水平」的两个直角弯；`columnGap` 只有 16px，折点 `xm` 落在间隙中，末段可能只有 3–8px，箭头（5.5px）几乎没有直线段。
- [StepExplanation.vue](../../../frontend/src/workspace/inspector/StepExplanation.vue) 的根是 `display: grid`，但没有 `grid-template-columns: minmax(0, 1fr)`，隐式列宽按最长内容（KaTeX、长代码行）计算；`<figure>` 还带浏览器默认的左右 40px 外边距。这两点导致公式和代码块撑出容器。
- 流程图缩略图的预览面尺寸来自 `slabSize`，图像尺寸读取前用默认比例；紧凑模式下 `PipelineDataView` 外层仍保留了网格与标题占位，图像与边框之间留白。
- 折叠按钮的图标为 17px，放在 `size="small"` 的 PrimeVue 按钮中，实际显示偏小；Tree 的分组展开图标使用 PrimeVue 默认图标。

### 前后端分工与执行后端
本变更只涉及前端展示和交互。算法仍由浏览器端 OpenCV.js 4.12（WASM，CPU）执行，执行环境名称继续显示在工具条右侧；不涉及后端、GPU 或回退逻辑的改动。

## Goals / Non-Goals

**Goals:**
- 修复用户评论中的 9 处问题，并落地 proposal 中列出的额外优化。
- 每项改动都有可自动化验证的单元测试；连线规则用布局函数的纯数据测试覆盖。

**Non-Goals:**
- 不恢复画布缩放平移，不改变 3D 透视切片的整体风格。
- 不调整 `core/`、`stores/` 中与运行、缓存、恢复相关的业务逻辑。
- 不改动其他页面和全局主题。

## Decisions

### 1. 工具条与左侧栏外壳上移到持久层，只对中间内容与右侧控件做 key 重建
- **做法**：把三栏网格布局、`WorkspaceToolbar`、`AlgorithmSidebar`、侧栏折叠状态和分组展开状态移到 `PipelineWorkspace.vue`（不带 key，切换算法时不卸载）。`PipelineWorkspaceSession` 仍按算法 key 重建，负责中央区域、弹窗与右侧控件栏，并通过状态上报事件（`toolbar-state`）同步工具条所需的 `running`/`ready`/`hasNextStep`/`nextStepLabel`/`hasParameters`/`executorLabel` 与 `defineExpose` 动作（`openMedia`/`openCache`/`runAll`/`runStep`/`resetParameters`），弹窗关闭后回调持久层的工具条焦点恢复方法。右侧栏的内容随算法变化本就需要重建，因此只把 `inspectorOpen` 提到持久层，通过 `v-model:inspector-open` 传给 Session，保证折叠状态不丢。
- **兼容标签数据**：算法栏的「需换素材」判断依赖当前素材。Session 通过一个 `source-change` 事件把当前素材上报给持久层；持久层用它计算树节点。
- **备选**：给 `AlgorithmSidebar` 加 `<KeepAlive>`。但 key 在父级，KeepAlive 无法跨父组件保活，且仍会触发重新挂载动画，因此不采用。
- **备选**：把折叠状态写入 `localStorage`。能解决状态丢失，但解决不了 DOM 重建闪烁，不采用。

### 2. 流程图布局：按前驱对齐 + 固定折点规则
- **对齐**：列内节点不再整体居中，而是按拓扑顺序给每个节点设置目标 y = 其主前驱（第一个输入）锚点对应的 y；同列冲突时按目标 y 排序并向下推开（最小间距 `rowGap`）。单输入单输出的链因此落在同一水平线上，起终点 y 相等时直接画水平直线。
- **折点**：相邻层连线的竖直段放在 `end.x - MIN_TAIL`（`MIN_TAIL = 14`）处；同一间隙多条连线时，按目标 y 排序依次向左错开 4px，但不小于 `start.x + 6`。为保证空间，`columnGap` 从 16 调到 28。这样相邻层连线最多两个直角，末段至少 14px。
- **跨层连线**：保留现有的上/下绕行通道，但出口和入口的竖直段同样遵守 `MIN_TAIL`。
- **验证**：在 `pipelineCanvas.test.ts` 中增加断言：Harris、Canny、Gabor 组等流程中，所有相邻层且起终 y 相等的边只有 2 个点；所有边折点数 ≤ 4（即 ≤ 2 个直角，跨层边 ≤ 4 个直角）；末段长度 ≥ 14；所有线段与非端点节点矩形不相交。
- **备选**：引入 dagre / elkjs 自动布局。能力更强，但新增依赖、改动范围大，并且需要重新适配透视切片尺寸，不符合「最简方案」原则，不采用。

### 3. 缩略图按实际比例铺满
- 紧凑模式下 `ImageRenderer` 只渲染图像本身（不渲染标题、备注占位），`img` 使用 `object-fit: cover` 填满预览面。
- 预览面尺寸由已读取的图像宽高比决定（已有 `@dimensions` 回传），宽度固定、高度按比例计算并限制在 [56, 100]px；读取前使用 4:3 默认值。因比例一致，`cover` 不会裁掉有效内容。

### 4. 步骤详情宽度
- `.step-explanation` 和 `.step-detail` 设置 `grid-template-columns: minmax(0, 1fr)`；`figure.formula` 清除默认外边距。
- 公式容器 `overflow-x: auto`，代码 `pre` 保持 `white-space: pre` 并 `overflow-x: auto`，最大宽度 100%。

### 5. 侧栏视觉
- 折叠按钮改为自定义的 32×32 图标按钮（仍使用 PrimeVue `Button` 的 `text` 变体，去掉 `size="small"`），图标使用 lucide `PanelLeftClose/Open`、`PanelRightClose/Open`，尺寸 18px。
- 算法栏顶部为标题行：左侧「算法」，右侧折叠按钮；右侧全局控件栏顶部同样为标题行：左侧折叠按钮，右侧「全局控件」标题。折叠后两侧均居中只显示展开按钮并隐藏标题。
- Tree 使用 `#togglericon` 插槽渲染 lucide `ChevronRight`（14px），展开时旋转 90°，过渡 160ms。
- 分组行和算法行都增加 `:hover` 背景（使用现有 `--wb-active-soft` 的更浅变体），选中态保持左侧色条。
- 「需换素材」通过 Tree 的 `#default` 插槽渲染为单独的小号弱化标签，节点数据中增加 `compatible` 字段，不再拼接到 `label`。

### 6. 状态标签与工具条
- 状态行改为 PrimeVue `Tag`（或带 class 的 `span`）两枚：状态标签按状态取色（待运行=中性，运行中=主色，完成=绿，部分完成=琥珀，未完成=红，已恢复=蓝灰），素材名标签为中性描边。移除参数回显。
- 工具条按钮使用 lucide `Play`、`StepForward`、`RotateCcw`。单步运行的 `title`/tooltip 为「下一步：<步骤名>」，步骤名从投影中的操作 label 获取。

### 7. 画布与参数组联动
- `GlobalControls` 的每个参数组增加 `data-operation` 属性和 `active` 状态（来自当前选中操作 id）。`InspectorSidebar` 监听选中操作变化，用 `scrollIntoView({ block: 'nearest', behavior })` 在侧栏内滚动；`prefers-reduced-motion` 时 `behavior: 'auto'`。
- 单步运行后 `PipelineGraph` 监听 `selected` 变化，对对应节点按钮调用 `scrollIntoView({ inline: 'nearest', block: 'nearest' })`，只作用于横向滚动容器。
- 运行中节点：`.state-running .op-badge` 增加 1.2s 的脉冲描边动画，放入已有的 `prefers-reduced-motion` 关闭规则中。

## Risks / Trade-offs

- **[Risk] 侧栏上移后 Session 与持久层之间新增事件，素材变更时兼容标签可能短暂过期** → Session 在素材变化的同一 tick 内上报；单测覆盖「切换素材后标签更新」。
- **[Risk] 对齐算法在多分支汇合（如特征融合、Gabor 四分支）时出现节点重叠或画布过高** → 同列按目标 y 排序后推开，并在测试中断言同列节点不重叠、画布高度不超过当前实现的 1.3 倍。
- **[Risk] `columnGap` 增大导致长流程（Gabor 组 13 个操作）横向更宽** → 画布本身支持横向滚动；同时单步推进时自动滚动到选中节点，抵消可见性问题。
- **[Trade-off] 缩略图使用 `cover`**：比例读取前的首帧可能有轻微裁切，读取后立即按真实比例重排，可接受。

## Migration Plan

纯前端改动，无数据迁移。按任务分组逐步提交，每组完成后运行类型检查与相关测试；出现回归时回退该组提交即可。
