# Tasks

## 1. 核心层（`src/core/`）按职责分层

- [x] 1.1 从 `frontend/src/core/pipeline/resolve.ts` 抽离 Sample 契约与数据类型兼容性校验（`compatible`、`checkSample`、`bindSample`）至 `frontend/src/core/compatibility/sample-validator.ts`，保持 `resolve.ts` 专注图校验与拓扑调度；验收标准：`npm --prefix frontend run build` 通过且 `frontend/tests/core/resolve.test.ts`、`frontend/tests/core/contracts.test.ts` 通过。
- [x] 1.2 将 `frontend/src/core/pipeline/registry.ts` 迁至 `frontend/src/core/registry/registry.ts`，将 `frontend/src/core/pipeline/parameters.ts` 迁至 `frontend/src/core/parameters/parameter-store.ts`，并同步全项目与测试导入路径；验收标准：`npx --prefix frontend vitest run tests/core/` 全部通过且无旧路径残留引用。

## 2. 独立插件与领域目录（`categories/`、`renderers/`、`explainers/`、`controls/`、`samples/`）

- [x] 2.1 从 `frontend/src/algorithms/{classic,basic,feature}Experiments.ts` 中抽离分类与分组定义至 `frontend/src/categories/{classic,basic,feature}.ts`，同步 `frontend/src/app/pipelineRegistry.ts` 与算法测试导入；验收标准：`npx --prefix frontend vitest run tests/algorithms/ tests/app/` 全部通过。
- [x] 2.2 从 `frontend/src/workspace/` 迁出 Renderer 与数据辅助至 `frontend/src/renderers/`（`image/ImageRenderer.vue`、`numeric/NumericArtifact.vue`、`evidence/PixelEvidence.vue`、`shared/{artifactSelection,artifactValues,useArtifactMatrices}.ts`），迁出 Explainer 至 `frontend/src/explainers/canny/CannyPrinciple.vue`，迁出 Control 至 `frontend/src/controls/{number/NumberParameter.vue,select/SelectParameter.vue}`，并同步注册表与对应单测；验收标准：`npx --prefix frontend vitest run tests/workspace/ArtifactViews.test.ts tests/workspace/EvidenceViews.test.ts tests/workspace/SelectParameter.test.ts` 全部通过。
- [x] 2.3 整合 `frontend/src/features/media-input/` 与 `frontend/src/core/data/{categorySamples,userSamples}.ts` 至 `frontend/src/samples/`（`definitions/samples.ts`、`storage/{categorySamples,userSamples}.ts`、`ui/{MediaInput.vue,UserSampleLibrary.vue}`），删除旧目录并同步所有引用与测试；验收标准：`npx --prefix frontend vitest run tests/features/ tests/core/userSamples.test.ts tests/workspace/categorySamples.test.ts` 全部通过（测试文件路径同步归整）。

## 3. 工作台状态抽离至 `src/stores/`

- [x] 3.1 抽出 `frontend/src/stores/workspace-store.ts`（左侧/右侧栏展开状态、窄屏断点与 Drawer 状态、素材/缓存弹窗可见性、算法分组树构造与选中映射）并补充单元测试；验收标准：新增 `workspace-store` 单测通过，且桌面端折叠与窄屏抽屉逻辑行为不变。
- [x] 3.2 抽出 `frontend/src/stores/sample-store.ts`（当前素材源、分类默认/记忆素材自动加载、用户素材选择/恢复与兼容检查）并补充单元测试；验收标准：新增 `sample-store` 单测通过，且素材默认加载与分类记忆行为与重构前一致。
- [x] 3.3 抽出 `frontend/src/stores/run-store.ts`（参数状态源、单步/全图运行调度、防抖/立即更新、`RunJournal` 恢复、缓存清理订阅与资源释放）和 `frontend/src/stores/selection-store.ts`（选中步骤/节点、详情产物列表派生与跨视图选择状态），并补充单元测试；验收标准：新增 store 单测与 `tests/workspace/PipelineWorkspace.test.ts`、`tests/workspace/reviewFixes.test.ts` 全部通过。

## 4. 工作台 UI 拆分与目录规范化（`src/workspace/`）

- [x] 4.1 将流程图与详情相关文件归入 `frontend/src/workspace/pipeline/`（`PipelineGraph.vue`、`PipelineMiniPreview.vue`、`pipelineCanvas.ts`、`pipelineIcons.ts`、`miniPreview.ts`）与 `frontend/src/workspace/inspector/`（`StepExplanation.vue`、`OperationInspector.vue`、`PipelineDataView.vue`、`PipelineExplainer.vue`、`codeHighlight.ts`）；验收标准：`npx --prefix frontend vitest run tests/workspace/PipelineGraph.test.ts tests/workspace/pipelineCanvas.test.ts` 全部通过。
- [x] 4.2 从 `PipelineWorkspaceSession.vue` 拆出独立区域组件：`workspace/toolbar/WorkspaceToolbar.vue`、`workspace/toolbar/MediaPickerDialog.vue`（并迁入 `CacheManagement.vue`）、`workspace/sidebar/AlgorithmSidebar.vue`、`workspace/sidebar/InspectorSidebar.vue`（并迁入 `GlobalControls.vue`）、`workspace/inspector/StepDetailPanel.vue`；将 `PipelineWorkspaceSession.vue` 瘦身为布局与 store 装配壳（< 180 行）；验收标准：`wc -l frontend/src/workspace/PipelineWorkspaceSession.vue` 小于 180 行，`npx --prefix frontend vitest run tests/workspace/` 全部通过。

## 5. 全量回归与本地验收

- [x] 5.1 运行完整前端类型检查、生产构建与全量单元测试；验收标准：`npm --prefix frontend run build`（含 `vue-tsc --noEmit`）退出码为 0，`npx --prefix frontend vitest run` 全部测试文件通过且无遗漏报错。
- [x] 5.2 在本地浏览器抽检 `/experiments/classic`、`/experiments/basic`、`/experiments/features`（桌面端 1440×900 与窄屏 390×844），验证左侧算法栏悬挂/折叠、右侧全局控件栏折叠、顶部工具条与弹窗、透视流程图与步骤详情面板、默认素材加载与浏览器端 OpenCV.js CPU 执行结果与重构前完全一致（本次为纯前端重构，不涉及后端与 GPU 路径，无需更新交付文档）。
