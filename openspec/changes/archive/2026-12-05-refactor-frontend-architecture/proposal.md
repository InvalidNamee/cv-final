# Proposal

## Why

当前前端在经过多轮功能与 UI 迭代后，目录边界和组件职责出现明显堆积：工作台入口 [PipelineWorkspaceSession.vue](file:///Users/wangyafei/Projects/cv-final/frontend/src/workspace/PipelineWorkspaceSession.vue) 膨胀至 758 行，将左侧算法栏、右侧全局控件栏、顶部工具条、素材/缓存弹窗、步骤详情以及全部运行时状态耦合在单个 Vue 文件中；同时 `frontend/src/workspace/` 平铺了 25 个文件，将 Renderer、Explainer、Control、画布布局与数据辅助混放，`core/` 下的注册、兼容性校验、参数管理与素材持久化也未按架构职责分层。趁当前功能与测试基线稳定，先完成一轮纯结构解耦与目录规范化，为后续接入远程执行器、多资源 Sample 与更多算法打好可维护基础。

## What Changes

本次变更为**纯前端架构重构与目录规范化**（不新增业务功能，不改变现有用户可见行为、交互与视觉样式），对照初期架构设计文档调整前端代码组织：

- **拆分 `PipelineWorkspaceSession.vue` 为工作台子区域组件**：
  - `workspace/toolbar/`：抽出顶部工具条与素材/缓存弹窗容器（`WorkspaceToolbar.vue`、`MediaPickerDialog.vue`、`CacheManagement.vue`）。
  - `workspace/sidebar/`：抽出左侧算法栏 `AlgorithmSidebar.vue`（悬挂容器、展开/收起轨、分组树与高亮样式）与右侧全局控件栏 `InspectorSidebar.vue`（悬挂容器、展开/收起轨、承载 `GlobalControls.vue`）。
  - `workspace/pipeline/`：归拢流程图画布及布局/图标/缩略图模块（`PipelineGraph.vue`、`PipelineMiniPreview.vue`、`pipelineCanvas.ts`、`pipelineIcons.ts`、`miniPreview.ts`）。
  - `workspace/inspector/`：抽出步骤详情面板 `StepDetailPanel.vue`，并归拢 `StepExplanation.vue`、`OperationInspector.vue`、`PipelineDataView.vue`、`PipelineExplainer.vue`、`codeHighlight.ts`。
  - `PipelineWorkspaceSession.vue` 瘦身为纯粹的布局与状态装配壳。
- **抽离工作台状态管理至 `src/stores/`**：
  - 将原集中于 `PipelineWorkspaceSession.vue` 的响应式状态与编排逻辑按职责拆分为 `workspace-store.ts`（侧栏/抽屉/算法树）、`sample-store.ts`（素材选择/默认加载/分类记忆/恢复）、`run-store.ts`（参数与运行调度/日志恢复/缓存订阅）、`selection-store.ts`（选中步骤/节点与跨视图联动）。
- **独立插件与领域目录（与架构文档对齐）**：
  - `src/renderers/`：从 `workspace/` 迁出 `ImageRenderer.vue`、`NumericArtifact.vue`、`PixelEvidence.vue` 及共享数据辅助（`artifactSelection.ts`、`artifactValues.ts`、`useArtifactMatrices.ts`）。
  - `src/explainers/`：从 `workspace/` 迁出 `CannyPrinciple.vue`。
  - `src/controls/`：从 `workspace/` 迁出 `NumberParameter.vue`、`SelectParameter.vue`。
  - `src/categories/`：从 `algorithms/` 中拆出声明式分类与分组定义（`classic.ts`、`basic.ts`、`feature.ts`），使算法定义文件专注 Pipeline 装配。
  - `src/samples/`：整合原 `features/media-input/` 与 `core/data/{categorySamples,userSamples}.ts`，统一收口素材定义、持久化与选择 UI。
- **规范 `src/core/` 分层**：
  - `core/registry/`：归拢注册表实现（原 `core/pipeline/registry.ts`）。
  - `core/compatibility/`：从 `core/pipeline/resolve.ts` 抽离 Sample 契约与数据类型兼容性校验（`sample-validator.ts`）。
  - `core/parameters/`：归拢参数状态源与模板解析（原 `core/pipeline/parameters.ts`）。
  - `core/pipeline/`、`core/execution/`、`core/data/`、`core/schema/` 各自保持单一职责（`core/schema/` 维持现有 5 个紧凑文件，不做过度碎化）。

### 包含与不包含范围
- **包含（本次重构范围）**：
  - 上述前端目录重组、组件拆分、状态抽离及全量 import 路径与单元测试同步更新。
  - 保持现有全部功能、UI 表现、IndexedDB 数据兼容（不修改数据库名、表名、算法/分类 ID）与 39 个前端测试文件全部通过。
- **不包含（非本次范围）**：
  - 不修改任何现有规范下的用户可见功能、文案或样式视觉效果。
  - 不改动后端 `backend/` 代码，不接入 `RemoteExecutor` 或 GPU 路径（留待后续变更）。
  - 不新增 `Stage` 折叠交互、`ExecutionTrace` 回放面板或新算法/新控件。
  - 区分作业要求与项目选做项：本轮重构属于**项目工程可维护性优化**，用于保障作业要求的本地经典 CV 与特征提取实验台可持续扩展，不替代作业中规定的后续算法/后端交付项。

## Capabilities

### New Capabilities
<!-- 纯结构重构，不引入新的对外可观察系统能力；已在 .openspec.yaml 中设置 skip_specs: true -->

### Modified Capabilities
<!-- 纯结构重构，不改变现有 specs 中的任何对外行为需求 -->

## Impact

- **受影响代码**：`frontend/src/`（`workspace/`、`core/`、`algorithms/`、`features/media-input/`、`app/pipelineRegistry.ts`、各实验页）以及 `frontend/tests/` 中对应模块的导入路径与新增状态/组件测试。
- **受影响 API / 依赖 / 后端**：无外部 HTTP API 变更，无新增第三方依赖，无后端代码变更，IndexedDB 持久化格式保持向后兼容。
