# Design

## Context

参见 [proposal.md](./proposal.md) 中的动机说明。当前前端存在两类结构性堆积：
1. [PipelineWorkspaceSession.vue](file:///Users/wangyafei/Projects/cv-final/frontend/src/workspace/PipelineWorkspaceSession.vue)（758 行）同时承载了工具条、素材/缓存弹窗、左侧算法栏、右侧全局控件栏、步骤详情区以及全部响应式运行/素材/选中状态。
2. `frontend/src/workspace/` 平铺了 25 个文件，将 Renderer、Explainer、Control、画布布局与数据辅助混在一起；`core/pipeline/` 同时承载了注册表、Sample 兼容性校验、参数存储与图解析；`core/data/` 与 `features/media-input/` 分散了素材相关逻辑；`algorithms/` 内混杂了 `Category` 定义。

### 前后端分工与执行后端说明
- **前后端分工**：本次变更为纯前端内部结构重组，不改动 `backend/`（FastAPI 后端与现有本地 HTTP 接口保持原样）。前端继续负责工作台交互、声明式 Pipeline 解析与可视化。
- **算法库与执行后端**：经典图像处理与特征提取算法继续通过前端 `executors/opencv/` 调用 OpenCV.js 4.12 WASM 在浏览器端 CPU 执行；执行后端由 `ExecutionSpec.executorId` 唯一标识并显示在顶部工具条右侧（无静默回退，亦不涉及 GPU 路径）。本次重构后 `executors/` 边界更清晰，便于后续接入 FastAPI/Python 远程执行器。

## Goals / Non-Goals

**Goals:**
- 对照初期架构设计文档，建立清晰的顶层分层目录：`core/`、`categories/`、`algorithms/`、`operations/`、`renderers/`、`explainers/`、`controls/`、`executors/`、`samples/`、`stores/`、`workspace/`、`pages/`、`app/`。
- 将 `PipelineWorkspaceSession.vue` 拆分为职责单一的区域组件与组合式 Store，使会话壳文件控制在 180 行以内，左侧算法栏与右侧全局控件栏各自拥有独立 SFC 与作用域样式。
- 消除模块间反向依赖，保持核心层单向依赖：`core/schema` → `core/compatibility` & `core/parameters` & `core/registry` → `core/pipeline` → `core/execution`。
- 全量保留现有对外行为、样式、IndexedDB 兼容性和全部 39 个测试文件验收通过。

**Non-Goals:**
- 不引入新的状态管理库（如 Pinia），不引入额外的构建/路由依赖。
- 不将 `core/schema/` 机械拆分为 14 个单接口碎文件（保持现有 5 个语义聚合文件，优先可读性）。
- 不修改 CSS 变量体系、交互逻辑、文案或任何已验收的视觉表现。
- 不在本次重构中实现新功能（如 Stage 折叠、ExecutionTrace 回放或 RemoteExecutor）。

## Decisions

### 1. 目标目录结构与文件映射

```
frontend/src/
├── core/
│   ├── schema/              # 保持 5 个紧凑定义文件：data, sample, pipeline, presentation, execution
│   ├── registry/            # registry.ts (原 core/pipeline/registry.ts)
│   ├── compatibility/       # sample-validator.ts (从 core/pipeline/resolve.ts 抽离 compatible, checkSample, bindSample)
│   ├── parameters/          # parameter-store.ts (原 core/pipeline/parameters.ts)
│   ├── pipeline/            # resolve.ts (专注图校验与拓扑排序), projection.ts
│   ├── execution/           # contracts, engine, resultCache, runManager, runJournal, restoreRun
│   └── data/                # store, artifacts, experimentDatabase, experimentCache, experimentMigration
├── categories/              # classic.ts, basic.ts, feature.ts (从 algorithms/*Experiments.ts 抽离)
├── algorithms/              # classicExperiments, basicExperiments, featureExperiments, classicImage, pipelineBuilder, edge-detection/canny
├── operations/opencv/       # 保持不变
├── executors/opencv/        # 保持不变
├── renderers/
│   ├── image/               # ImageRenderer.vue
│   ├── numeric/             # NumericArtifact.vue
│   ├── evidence/            # PixelEvidence.vue
│   └── shared/              # artifactSelection.ts, artifactValues.ts, useArtifactMatrices.ts
├── explainers/
│   └── canny/               # CannyPrinciple.vue
├── controls/
│   ├── number/              # NumberParameter.vue
│   └── select/              # SelectParameter.vue
├── samples/
│   ├── definitions/         # samples.ts (原 features/media-input/samples.ts)
│   ├── storage/             # categorySamples.ts, userSamples.ts (原 core/data/)
│   └── ui/                  # MediaInput.vue, UserSampleLibrary.vue (原 features/media-input/)
├── stores/
│   ├── workspace-store.ts   # 侧栏开关、窄屏断点/Drawer、弹窗状态、算法分组树构造
│   ├── sample-store.ts      # 当前素材、分类记忆/默认演示图加载、素材恢复与兼容校验
│   ├── run-store.ts         # 参数状态源、单步/全图执行、防抖调度、RunJournal 恢复、缓存清理订阅
│   └── selection-store.ts   # 选中步骤/数据节点、详情产物派生、跨视图像素/灰度联动
└── workspace/
    ├── PipelineWorkspace.vue
    ├── PipelineWorkspaceSession.vue   # 瘦身后的布局与 store 装配壳 (< 180 行)
    ├── workbench.css
    ├── workspaceProps.ts
    ├── toolbar/             # WorkspaceToolbar.vue, MediaPickerDialog.vue, CacheManagement.vue
    ├── sidebar/             # AlgorithmSidebar.vue, InspectorSidebar.vue, GlobalControls.vue
    ├── pipeline/            # PipelineGraph.vue, PipelineMiniPreview.vue, pipelineCanvas.ts, pipelineIcons.ts, miniPreview.ts
    └── inspector/           # StepDetailPanel.vue, StepExplanation.vue, OperationInspector.vue, PipelineDataView.vue, PipelineExplainer.vue, codeHighlight.ts
```

### 2. 状态抽离采用轻量 Vue Composables 而非引入 Pinia
- **选择**：在 `src/stores/` 中编写基于 Vue 3 `ref` / `shallowRef` / `computed` / `watch` 的工厂函数（`useWorkspaceStore`、`useSampleStore`、`useRunStore`、`useSelectionStore`），由 `PipelineWorkspaceSession.vue` 在会话初始化时实例化并在 `onBeforeUnmount` 自动清理。
- **理由**：当前工作台通过 `<PipelineWorkspaceSession :key="algorithmId + ':' + version" />` 实现算法切换时的完整会话重建与资源释放；局部工厂 composable 天然绑定组件生命周期，避免全局单例状态跨算法残留，且零新增依赖、最简可读。
- **备选方案**：引入 Pinia 全局 store；但需要在切换算法时手动重置所有 Map/AbortController/DataStore 引用，增加生命周期出错风险，故不采用。

### 3. 侧边栏与工具条拆分边界
- **选择**：
  - `AlgorithmSidebar.vue` 独占左侧算法栏 DOM（含悬挂 `<aside>`、右侧收起/展开图标按钮、`Tree` 组件及其 `:deep(.p-tree*)` 样式），通过 props/emits 与 `workspace-store` 交互；窄屏 Drawer 复用的 `Tree` 可直接复用同一棵树配置或子组件。
  - `InspectorSidebar.vue` 独占右侧全局控件栏 DOM（含悬挂 `<aside>`、左侧收起/展开图标按钮、承载 `GlobalControls.vue`）。
  - `WorkspaceToolbar.vue` 独占顶部工具条按钮组与执行环境展示；`MediaPickerDialog.vue` 封装素材选择弹窗（`MediaInput` + `UserSampleLibrary`）。
  - `StepDetailPanel.vue` 独占流程图下方的步骤详情卡片（标题、`StepExplanation`、`detail-images` 网格与 `PipelineDataView`）。
- **理由**：彻底消除 758 行单文件混合样式与逻辑的问题，后续调整任意一侧栏、工具条或详情面板只需改动对应目录文件。

### 4. 直接更新导入路径而非保留永久转发文件
- **选择**：迁移文件后直接同步更新 `frontend/src/` 与 `frontend/tests/` 中的全部相对导入路径，删除旧空路径文件（如旧 `features/media-input/`）。
- **理由**：项目内无外部消费者，保留转发壳会造成“同一模块两处入口”的认知负担，与本次规范化目标相悖。

## Risks / Trade-offs

- **[Risk] 样式作用域变化导致侧边栏/工具条局部布局偏移** → **Mitigation**：迁移 `<style scoped>` 时，父容器网格规则（`.workspace-layout`、`.library-collapsed`、`.inspector-collapsed`、`--library`/`--inspector`）留在 `PipelineWorkspaceSession.vue`，侧边栏自身定位与 Tree 内部样式随 `AlgorithmSidebar.vue` / `InspectorSidebar.vue` 迁出，迁移后运行全量单测并在真实浏览器抽检桌面端与窄屏布局。
- **[Risk] 拆分 `run-store` / `sample-store` 时引入循环依赖或遗漏 `onBeforeUnmount` 资源释放** → **Mitigation**：明确单向组装顺序（`workspace` → `sample` → `run` → `selection`），所有 `AbortController`、定时器、`store.release`、缓存取消订阅集中注册在各自 store 的 `dispose()` 或 Vue `onBeforeUnmount` 钩子中，并通过既有 `PipelineWorkspace.test.ts`、`reviewFixes.test.ts` 回归验证。
- **[Risk] 大量文件移动导致测试导入路径报错** → **Mitigation**：按「核心层 → 插件/素材层 → Store 层 → Workspace UI 层」四个独立阶段分步迁移，每阶段完成后立即运行 `npm run build`（含 `vue-tsc --noEmit`）和 `npx vitest run` 验证。

## Migration Plan

1. **阶段 1（核心层分层）**：拆分 `core/compatibility/sample-validator.ts`，迁移 `core/registry/registry.ts`、`core/parameters/parameter-store.ts`，同步 `core/` 与 `tests/core/` 导入并验证通过。
2. **阶段 2（领域插件与素材层独立）**：迁出 `categories/`、`renderers/`、`explainers/`、`controls/`、`samples/`，更新 `app/pipelineRegistry.ts` 与相关测试并验证通过。
3. **阶段 3（状态抽离至 `stores/`）**：将 `PipelineWorkspaceSession.vue` 中的脚本逻辑依次抽离到 `stores/{workspace,sample,run,selection}-store.ts`，并补充 store 级单元测试。
4. **阶段 4（Workspace UI 拆分与收尾）**：将 `PipelineWorkspaceSession.vue` 模板拆分为 `toolbar/`、`sidebar/`、`pipeline/`、`inspector/` 子目录组件，运行全量类型检查、生产构建、单元测试与本地页面回归验收。
5. **回滚策略**：本次为纯前端文件移动与重构，无数据迁移；任一阶段如遇阻可直接 `git checkout` 回退至上一阶段提交。
