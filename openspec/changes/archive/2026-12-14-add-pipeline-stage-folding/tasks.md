# Tasks

## 1. Schema、投影与算法模块划分

- [x] 1.1 扩展 `frontend/src/core/schema/pipeline.ts` 中的 `Stage`（增加 `collapsible?: boolean`、`previewNodeIds?: readonly string[]`、`color?: string`）与 `frontend/src/core/pipeline/resolve.ts` 中的 `previewNodeIds` 校验；扩展 `frontend/src/core/pipeline/projection.ts` 输出 `stages: ProjectedStage[]`（含排除最终输出节点的 `internalDataNodeIds`、跨边界外部输入输出以及内部微缩拓扑边）。验收标准：`tests/core/resolve.test.ts` 新增非法 `previewNodeIds` 校验失败用例及 `ProjectedStage` 投影边界用例并通过。
- [x] 1.2 为 `canny`（3 个展开阶段）、`gabor-bank`（`四方向 Gabor 滤波组`，默认折叠）、`feature-fusion`（`灰度特征分支` + 默认折叠 `梯度方向特征分支`）、`histogram-equalization`（`直方图统计与映射构造`，默认折叠）配置可折叠 `Stage` 与 `previewNodeIds`，并在 `pipelineBuilder.ts` 支持可选 `stages`；短流程保持无 `collapsible` 阶段。验收标准：`npx --prefix frontend vitest run tests/core/ tests/algorithms/` 全部通过且 4 个典型算法的阶段解析与默认折叠标记符合预期。

## 2. 画布布局引擎折叠与重路由

- [x] 2.1 在 `frontend/src/workspace/pipeline/pipelineCanvas.ts` 实现 `layoutPipeline(projection, collapsedStageIds)`：生成折叠态 `kind: 'stage'` 节点并隐藏内部操作与非最终输出的中间数据节点；将跨边界连线重连并去重到模块端口，多端口均匀分配锚点；为展开态 `collapsible` 阶段输出互不重叠的 `stageBoxes` 分组框坐标。验收标准：`tests/workspace/pipelineCanvas.test.ts` 新增覆盖全折叠、默认折叠与部分折叠态的纯数据测试：所有边保持正交（水平/竖直）、末段 `>= 14px`、不穿过非端点节点、折叠显著压缩画布宽度、展开分组框互不重叠，原有 33 项测试继续通过。

## 3. 模块视觉标识与双态缩略图

- [x] 3.1 新建 `frontend/src/workspace/pipeline/stageSchematic.ts` 与 `frontend/src/workspace/pipeline/StageThumbnail.vue`，实现折叠模块的双态缩略图：运行前生成反映模块串行/并行/汇合拓扑的 SVG 示意图；运行后按代表产物自动渲染单图铺满、多路并行 2×2 拼图或 `PipelineMiniPreview` 迷你预览，并在异常/空结果时安全回退。验收标准：补充 `StageThumbnail` 与 `stageSchematic` 单元测试，断言 `gabor-bank` 运行前显示 4 路并行 SVG 示意、运行后渲染 2×2 四格预览图，`canny` 预处理运行后渲染平滑图铺满缩略图。
- [x] 3.2 在 `frontend/src/workspace/pipeline/PipelineGraph.vue` 渲染可折叠模块的视觉区分：展开态独立强调色虚线分组框（含标题、步数徽标、收起按钮）与折叠态叠层高亮卡片（含模块徽标、步数、展开按钮、运行状态/进度 `m/n`），支持双击展开及有可折叠模块时的画布级「全部展开 / 全部收起」按钮，同时遵守 `prefers-reduced-motion`；短流程不显示任何折叠 UI。验收标准：更新 `tests/workspace/PipelineGraph.test.ts` 验证展开框/折叠卡/全部展开收起切换、折叠态保持实验最终输出节点独立显示，以及短流程不出现分组框或批量折叠按钮。

## 4. 工作台状态联动

- [x] 4.1 扩展 `frontend/src/stores/selection-store.ts` 与 `frontend/src/workspace/inspector/StepDetailPanel.vue` 支持选中折叠模块后展示模块摘要（描述、子步骤列表与实时状态，点击子步骤触发模块展开并定位至该步）及模块输入/输出产物。验收标准：补充 `tests/stores/runAndSelectionStore.test.ts` 与详情组件单测，验证选中折叠模块后展示模块摘要且点击子步骤能展开模块并选中对应操作。
- [x] 4.2 扩展 `frontend/src/workspace/PipelineWorkspaceSession.vue`、`frontend/src/workspace/sidebar/InspectorSidebar.vue` 与 `frontend/src/workspace/sidebar/GlobalControls.vue`：支持单步推进折叠模块内部时保持折叠并显示 `m/n` 进度；选中折叠模块时右侧栏同时高亮并滚动定位该模块关联的所有参数组，不隐藏任何参数。验收标准：补充组件与联动测试验证折叠态单步运行不自动展开且进度计数递增，选中模块后所有包含的参数组均获得高亮 class。

## 5. 全量回归与本地验收

- [x] 5.1 运行 `npm --prefix frontend run build`（含 `vue-tsc --noEmit`）与 `npm --prefix frontend test`；验收标准：类型检查、构建与全部测试文件 100% 通过。
- [x] 5.2 启动本地前端（`http://127.0.0.1:4173`）在 `1440×900` 与 `390×844` 视口抽检 `/experiments/features`（`gabor-bank` 默认折叠 2×2 拼图、`feature-fusion` 分支折叠）、`/experiments/classic`（`canny` 三阶段展开与折叠吸收中间产物、直方图均衡化默认折叠）与 `/experiments/basic`（短流程无多余模块壳）；验收标准：可折叠模块框线/徽标识别清楚、双态缩略图正常切换、连线正交末段清晰、0 控制台/页面报错（本变更为纯前端视图重构，不涉及后端与 GPU 路径，无需更新交付文档）。
