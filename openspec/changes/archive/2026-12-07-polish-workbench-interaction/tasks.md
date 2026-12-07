# Tasks

## 1. 侧栏外壳持久化与视觉

- [x] 1.1 把三栏布局、`AlgorithmSidebar`、`libraryOpen`、`expandedGroups` 移到 `PipelineWorkspace.vue`（不随算法 key 重建），`inspectorOpen` 通过 `v-model:inspector-open` 传入 `PipelineWorkspaceSession`；Session 通过事件上报当前素材供算法栏计算兼容标签；窄屏 Drawer 行为保持不变。验收标准：新增测试断言切换算法后算法栏根元素是同一个 DOM 节点、分组展开状态与右栏折叠状态保持，`tests/workspace/PipelineWorkspace.test.ts` 与 `tests/stores/workspaceStore.test.ts` 通过。
- [x] 1.2 算法栏增加「算法」标题行，折叠按钮位于标题行右侧；两侧折叠按钮去掉 `size="small"`，点击区域 32×32、lucide 图标 18px；右栏折叠按钮位于顶部左侧。验收标准：组件测试断言标题文本、按钮 `aria-label`、图标 `width`/`height` 为 18，折叠后标题隐藏。
- [x] 1.3 Tree 分组展开图标改为 `#togglericon` 插槽中的 lucide `ChevronRight`（14px，展开旋转 90°，160ms 过渡），分组行与算法行增加悬停背景；「需换素材」改为 `#default` 插槽中的独立弱化标签，树节点 `label` 不再拼接后缀。验收标准：测试断言不兼容算法的节点 `label` 为纯算法名且渲染出独立标签元素，toggle 图标为 lucide SVG；`workbench`/组件样式中存在分组行 `:hover` 规则。
- [x] 1.4 将 `WorkspaceToolbar` 上移至持久层 `PipelineWorkspace.vue`（不随算法 key 重建），由 `PipelineWorkspaceSession` 通过状态同步与暴露动作驱动运行、单步、重置、素材/缓存弹窗及关闭后焦点恢复。验收标准：新增测试断言切换算法后 `div[aria-label="实验工具条"]` 为同一 DOM 节点，且运行、单步提示与弹窗焦点恢复行为正常。
- [x] 1.5 右侧 `InspectorSidebar` 顶部增加「全局控件」标题（折叠按钮在左、标题在右，折叠后隐藏标题）。验收标准：组件测试断言展开态显示「全局控件」标题且折叠后隐藏。

## 2. 流程图布局与缩略图

- [x] 2.1 重写 `pipelineCanvas.ts` 的纵向排布：按主前驱锚点对齐、同列按目标 y 排序推开；`columnGap` 调整为 28；相邻层折点放在 `end.x - 14`，同间隙多线依次错开 4px；跨层连线入口/出口末段同样不短于 14px。验收标准：`tests/workspace/pipelineCanvas.test.ts` 新增断言覆盖 Harris、Canny、Gabor 滤波器组、特征融合：起终 y 相等的相邻层边只有 2 个点，相邻层边 ≤ 2 个直角，所有边末段 ≥ 14px，线段不穿过非端点节点，同列节点不重叠，原有 32 项测试继续通过。
- [x] 2.2 紧凑模式 `ImageRenderer` 只渲染图像，`img` 使用 `object-fit: cover`；流程图数据节点预览面按 `@dimensions` 回传的宽高比计算高度（限制在 56–100px，读取前 4:3）。验收标准：测试断言紧凑模式不渲染 `figcaption` 与备注段落，读取 200×100 图像后预览面宽高比为 2:1；`tests/workspace/PipelineGraph.test.ts` 通过。

## 3. 步骤详情与状态区

- [x] 3.1 `.step-explanation`、`.step-detail` 设置 `grid-template-columns: minmax(0, 1fr)`，公式 `figure` 清除默认外边距，公式容器与代码 `pre` 在块内横向滚动。验收标准：组件测试断言公式 `figure` 计算样式外边距为 0、代码块 `overflow-x` 为 `auto`；浏览器中 Harris「选择角点」详情无页面横向溢出（`document.documentElement.scrollWidth <= clientWidth`）。
- [x] 3.2 状态行改为状态标签 + 素材名标签，按状态使用不同配色，移除「 · 」拼接和参数回显。验收标准：`tests/workspace/WorkbenchPresentation.test.ts` 新增断言：运行完成后显示「处理完成」标签与素材名标签，状态区文本不含「 · 」且不含参数值；相关旧断言同步更新。

## 4. 工具条与联动

- [x] 4.1 工具条「运行全部」「单步运行」「重置参数」加 lucide `Play`、`StepForward`、`RotateCcw` 图标；「单步运行」提示为「下一步：<步骤名>」，无下一步时禁用。验收标准：组件测试断言三个按钮含 SVG 图标，单步按钮 `title` 包含下一步操作 label。
- [x] 4.2 选中操作节点时，右侧对应参数组带 `data-operation` 与高亮 class 并在侧栏内 `scrollIntoView`；无参数组时不滚动。单步运行后画布对新选中节点调用 `scrollIntoView`。运行中操作节点显示脉冲动画，`prefers-reduced-motion` 下关闭。验收标准：测试中 mock `scrollIntoView`，断言选中「选择角点」后「选择 Harris 角点」参数组获得高亮 class 且被调用一次，选中无参数的节点时不调用；单步运行后画布节点的 `scrollIntoView` 被调用；样式中脉冲动画位于 reduced-motion 关闭规则内。

## 5. 回归与验收

- [x] 5.1 运行 `npm --prefix frontend run build`（含 `vue-tsc --noEmit`）与 `npm --prefix frontend test`。验收标准：构建退出码为 0，全部测试文件通过。
- [x] 5.2 浏览器验收 `/experiments/features`、`/experiments/classic`、`/experiments/basic`（1440×900 与 390×844）：折叠按钮与左右栏标题、分组悬停与 chevron、切换算法时工具条与左侧栏均不闪烁且折叠状态保持、缩略图无留白、链式连线为直线且箭头末段完整、详情公式和代码不溢出、状态标签、单步提示、参数组联动高亮与滚动，0 控制台错误。验收标准：逐项记录 PASS/FAIL 并附截图；本轮不涉及后端与 GPU 路径，交付文档无需更新。
