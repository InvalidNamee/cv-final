# Proposal

## Why

当前多步骤与多分支算法（如 `canny`、`gabor-bank`、`feature-fusion`、`histogram-equalization`）的流程图横向跨度大，首屏需要横向滚动才能看清主干；尽管 `core/schema/pipeline.ts` 与 `core/pipeline/resolve.ts` 已定义并校验了 `Stage`（含 `defaultCollapsed`），但投影层、布局引擎与画布尚未支持按语义模块折叠与展开，也无法为折叠后的模块提供缩略图概览。趁工作台布局、状态与画布正交连线已经稳定，实现声明式的模块折叠与双态缩略图，兼顾流程清晰度与空间紧凑性。

## What Changes

- **声明式可折叠模块投影与收放**：支持将带有 `collapsible: true` 的 `Stage` 在画布上按模块折叠与展开；折叠时把该阶段的操作节点及其内部/阶段性中间产物收入模块内（仅保留实验最终输出节点为独立终点切片），并将跨越模块边界的数据连线重连到模块端口，同时保持正交无穿插与末段不短于 14px 的规则。
- **可折叠模块的明确视觉标识**：
  - 展开态：使用带有独立强调色的圆角虚线/淡底分组框框出可折叠模块边界，顶部展示模块名、步骤数标签与「收起」图标按钮。
  - 折叠态：渲染为带叠层边与高亮强调边框的可折叠模块卡片（带模块名、步数徽标、展开按钮与状态指示），与普通单步数据切片一眼区分；有可折叠模块时在画布顶部提供「全部展开 / 全部收起」快捷切换。
- **双态模块缩略图**：
  - 运行前：渲染模块内部拓扑的轻量 SVG 微缩示意（串行链路、四路并行滤波、双分支汇合等）。
  - 运行后：自动切换为该模块的代表性真实产物缩略图——单主输出图像铺满显示，多路并行图像（如 4 方向 Gabor 响应）展示 2×2 拼图缩略图，非图像产物复用 `PipelineMiniPreview`（直方图/曲线/热力图）。
- **工作台交互联动**：
  - 点击折叠模块时，下方详情区显示模块摘要（模块简介、子步骤列表与实时状态，点击列表某一步可自动展开模块并跳至该步详情）以及模块输入与代表输出产物；双击模块或点击展开按钮可原位展开。
  - 单步运行推进至折叠模块内部时保持折叠并在模块状态展示进度（如 `1/3`），不强行撑开画布。
  - 选中折叠模块时，右侧全局控件栏同时高亮该模块包含的所有操作参数组，不隐藏任何参数。
- **首批默认配置策略**：覆盖 `canny`（3 个阶段，默认展开）、`gabor-bank`（`四方向 Gabor 滤波组`，默认折叠并展示 2×2 拼图）、`feature-fusion`（`灰度特征分支` 展开 + `梯度方向特征分支` 默认折叠）、`histogram-equalization`（`直方图统计与映射构造`，默认折叠）；1–3 步短流程不包壳，保持平铺。

### 包含与不包含（及作业交付边界说明）
- **包含**：`Stage` 折叠/展开投影与布局、可折叠模块的视觉框/堆叠卡片/双态缩略图、详情模块摘要、多参数组联动高亮、首批 4 个典型算法的 `Stage` 定义及单元测试与本地浏览器验收。
- **不包含**：前端执行后端改造、新增 FastAPI 接口或 PyTorch/GPU 路径；流程图缩放平移；运行历史与回放；短流程强行分组。
- **作业与选做区分**：本变更为前端可视化与教学体验的**项目选做优化**，建立在作业基线（本地浏览器端 OpenCV.js 4.12 CPU 执行）之上，不改变作业规定的底层算子与计算结果。

## Capabilities

### New Capabilities
<!-- 无；行为归属既有工作台能力 -->

### Modified Capabilities
- `pipeline-workbench`：追加流程图模块折叠与展开、可折叠模块视觉区分与双态缩略图、折叠态详情/单步/参数联动，以及首批多步/多分支算法的默认模块配置要求（采用 `ADDED` 追加独立 Requirement，不修改在途变更 `polish-workbench-interaction` 中的条目）。

## Impact

- **受影响前端模块**：`core/schema/pipeline.ts`、`core/pipeline/{resolve,projection}.ts`、`algorithms/{edge-detection/canny,featureExperiments,classicExperiments,pipelineBuilder}.ts`、`workspace/pipeline/{pipelineCanvas,stageSchematic,PipelineGraph,StageThumbnail}.*`、`stores/selection-store.ts`、`workspace/inspector/StepDetailPanel.vue`、`workspace/sidebar/{GlobalControls,InspectorSidebar}.vue` 与对应测试。
- **依赖 / 后端 / 数据**：零新增第三方依赖；不改动 `backend/`；不改变 IndexedDB 存储结构或缓存键。
- **在途变更提示**：`polish-workbench-interaction` 尚未归档，归档时建议先归档 `polish-workbench-interaction` 再归档本变更，或直接顺次合并 `ADDED` 需求。
