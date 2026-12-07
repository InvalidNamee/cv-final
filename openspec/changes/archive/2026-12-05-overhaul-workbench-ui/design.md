# Design

## Context

动机、破坏性调整范围与作业边界见 `proposal.md`，各能力外部行为契约见 `specs/`。

当前工作台代码中存在以下结构性问题：

- **中央流程图占空间且交互沉重**：`pipelineCanvas.ts` 将所有数据与操作节点均设为 `184px` 宽的大矩形卡片（横向步距 `274px`），并把状态文字、全部端口名、预览图挤在卡片正面上，`PipelineGraph.vue` 为此附加了缩放/平移工具条、指针/滚轮/双指手势和 `ResizeObserver` 视口计算，小屏或分支流程需要反复缩放。
- **信息重复与空间低效**：`PipelineWorkspaceSession.vue` 把算法简介、输入/输出与重复的 `执行环境 · 浏览器 CPU` 放在右栏 `GlobalControls.vue` 顶部（而工具条右侧已经显示执行环境），使用单色中点分隔；`OperationInspector.vue` 为数值参数纵向堆叠「标签 → 滑动条 → 占满整行的 InputNumber」，少量离散选项仅在 `choices.length <= 4` 时展开，6 个边缘核（`edgeKernelChoices`）落入下拉；底部仍有单独的 `.comparison` 对照区。
- **左侧栏未悬挂且折叠控件粗糙**：`.work-library` 未设置 `position: sticky`，默认文本按钮「收起算法栏 / 收起全局控件」占去顶部一行，Tree 分组与叶子缩进较宽且选中项与悬停态区分偏弱。
- **详情区样式割裂与按钮变形**：`PixelEvidence.vue`、`NumericArtifact.vue`、`CacheManagement.vue` 中大量按钮与数字输入框使用浏览器默认裸样式；`.detail-images` 与 `.pixel-evidence` / `.numeric-artifact` 使用网格布局且未约束子项对齐与按钮尺寸，当同行存在较高图像预览卡片时，定位按钮被拉伸到与整格同宽或同高。
- **代码无高亮、弹窗不能点空白退出、首次进入无默认输入**：`StepExplanation.vue` 直接渲染纯 `<pre><code>`；`Dialog` 未开启 `dismissableMask`；`restoreMedia()` 在无分类历史选择时保持空白，未自动加载分类首个图像样例。

## Goals / Non-Goals

**Goals:**

- 在保留全部 OpenCV 算法执行、数据存储、缓存清理与逐步讲解能力的前提下，把实验工作台重构为紧凑、高信息密度、视觉统一的界面。
- 用纯 DOM/SVG + CSS 透视斜切构建论文网络图风格的伪 3D 流程图，大幅压缩横向空间，同时保持真实 DAG 依赖和清晰交互。
- 让实验工作台及配套 PrimeVue 控件拥有现代清晰的主题配色与表面层级，消除无样式原生控件与按钮拉伸问题。
- 实现打开实验即有可用输入（优先分类记忆，其次分类首个图像 demo）、弹窗点空白关闭以及离线只读代码语法高亮。

**Non-Goals:**

- 不专门修改或重新设计工作台以外的页面（`HomePage.vue`、`AboutPage.vue`、`NavBar.vue`、`AppFooter.vue`、`TraditionalPage.vue`），也不把外围页面样式同步列入本轮任务；若调整全局主题色，不严格保证外围页面不受影响。
- 不引入 WebGL / Three.js 真 3D 引擎、不保留画布缩放/拖拽平移/复位、不保留最下方独立输入输出对照面板。
- 不新增算法、不修改 OpenCV.js 4.12 计算数值、不改 FastAPI 后端 API、不引入 GPU 执行路径、不引入远程字体或 CDN 资源。

## Decisions

### 1. 全局主题色与工作台配色（不专门适配外围页面）

允许直接调整 `frontend/src/app/theme.ts`（PrimeVue 语义色阶）与 `frontend/src/app/base.css`（全局表面色、主强调色、边框与控件 token），并新增 `frontend/src/workspace/workbench.css` 定义工作台专用布局、输入/输出语义徽章色、伪 3D 层板与 `.hljs-*` 代码高亮 token。Teleport 出来的弹窗（`Dialog`）、抽屉（`Drawer`）、按钮与滑块可直接继承统一的全局主题。本轮不专门调整首页、关于页、导航栏或传统占位页的布局与样式，外围页面随全局 token 自然变化即可。

替代方案：为避免波及外围页面而在 `.pipeline-workspace` 和各弹窗根元素下做局部 CSS 变量覆写。放弃，这会增加 Teleport 弹窗和 PrimeVue 组件的样式维护复杂度，且用户已明确允许修改全局主题色。

### 2. 悬挂式左侧栏、右置树展开箭头、显式侧边栏图标与精简工具条

- **悬挂与宽度控制**：`.work-library` 在桌面端设置为 `position: sticky; top: calc(var(--nav-height) + 1rem); max-height: 78dvh; overflow: auto;`，展开态设定明确宽度（如 `216px`），收起态收窄为紧凑竖条（`44px`）。通过 PrimeVue Tree 样式收紧节点垂直内边距与层级缩进，为当前选中算法设置柔和主题底色与左侧强调指示条；同时将分组节点的 `.p-tree-node-toggle-button` 移至行最右端（`order: 2; margin-inline-start: auto;`），与左侧缩进文本分隔开。
- **原位内缘显式侧边栏图标**：左栏的展开/收起按钮保留在其右上/右缘靠近画布一侧，右栏保留在其左上/左缘靠近画布一侧；将通用尖角箭头替换为语义明确的左/右侧边栏 SVG 图标（包含外框、分栏线与指示小箭头），保持清晰 `aria-label` 与 `aria-expanded`。
- **精简工具条**：移除顶部工具条「选择素材」按钮旁冗余的 `<span v-if="source">{{ source.sample.name }}</span>`，由底部 `.status-line` 与流程图首层节点承担当前素材提示。
- **动效控制**：在 `.workspace-layout` 的列宽与侧栏内容透明度上应用轻量 CSS 过渡；在 `:root[data-reduced-motion]` 与 `@media (prefers-reduced-motion: reduce)` 下自动归零。

替代方案：保持文本折叠按钮或使用抽屉替代桌面侧栏。放弃，不符合用户对内侧图标折叠与桌面悬挂浏览的明确要求。

### 3. 欧氏 $(x, y, z)$ 透视堆叠流程图与轴平行无穿越连线（纯 DOM/SVG + CSS 透视）

- **技术选型**：继续以纯 DOM/SVG + 显式欧氏 $(x, y, z)$ 透视投影与 CSS 3D 变换实现，不引入 WebGL/Three.js；`pipelineCanvas.ts` 精确建模三维坐标、透视层板包围盒与轴平行连线几何，使布局完全可测且可读。
- **欧氏坐标系 $(x, y, z)$ 与 $+z$ 轴逆时针透视层板**：
  - 假定平面图像定义在 $x = 0$ 平面（沿水平深度/宽度方向 $y$ 与竖直高度方向 $z$ 取值），将其绕 $+z$ 轴逆时针旋转一定角度并施加透视变换（在屏幕坐标下对应左侧边缘更近/更大、右侧边缘退入纵深/更小，CSS 以 `perspective` + 正向 `rotateY(+θ)` 表达）；
  - 为确保清晰辨认原图与中间计算产物，数据层板尺寸显著放大（视觉高度约 `110–145px`、正面足够宽大清晰，保留薄侧边体现立体厚度）；有真实缩略图时完整贴附层板正面，无缩略图时展示放大后的语义图标。中文名称与状态置于正向下方且不遮挡或被斜切。
- **沿正向向量 $(a, b, c)$ ($a, b, c > 0$) 堆叠展开与紧凑布局**：
  - 整个 pipeline 按拓扑顺序沿正向三维向量 $(a, b, c)$（$a, b, c > 0$，方向与 $+z$ 逆时针旋转一致）作为堆叠块按步骤展开，利用透视侧叠效果收紧横向步距（相比旧版水平正放大幅压缩空间，同时比微小斜切卡片放大图像主体）；平行分支沿竖直/斜纵深错层展开，算子使用紧凑圆形/圆角矩形语义图标与近旁精简标签。
- **严格平行于 $y$ 轴与 $z$ 轴的零穿越折线箭头**：
  - 由透视/倾斜方向确定画布投影中的 $y$ 轴（沿层板倾斜退入的纵深轴或主展开行进轴）与 $z$ 轴（竖直轴）方向基向量；
  - 所有操作节点与中间结果节点之间的连接线均构造为**仅由平行于 $y$ 轴和平行于 $z$ 轴的线段组成**的折线路径（带清晰圆角转折或直接正交/斜交折线，并在末端附带箭头）；
  - `pipelineCanvas.ts` 对每条连线的各段线束执行**全部非起点、非终点节点包围盒的碰撞检测**；一旦发现直线通道经过任何无关节点（包括操作节点或数据层板及其标题包围盒），自动将竖向/斜向过渡段分配至间隙走廊或画布上/下方安全轨道（含多轨防重叠偏移），从算法层面严格保证**零穿越**。
- **删除缩放/平移/复位**：彻底移除 `.canvas-tools` 工具条、指针拖拽缩放、滚轮缩放与方向键平移；节点保留原生 `<button>` 焦点与 Tab/Enter 键盘选择，极端多分支流通过容器 `overflow-x: auto` 平滑查看。

替代方案：引入 Cytoscape/Three.js。放弃，前者不自带论文斜切层板视觉，后者过重且削弱文本可读性与单元测试稳定性。

### 4. 移除最下方独立对照区与重排标题/右侧栏

- **移除 `.comparison`**：删除 `PipelineWorkspaceSession.vue` 最底部的「当前输入与结果」独立面板；用户通过流程图首层输入板与末层输出板直接观察整体输入输出关系，点击任一层板即可在图下方详情区查看完整高分辨率图像或结构化产物。状态行继续展示当前有效输入名称、生效参数摘要与运行状态。
- **信息重排**：在中央主标题 `<h1 class="page-title">` 下方新增紧凑的算法头区，展示 `algorithm.description` 以及用区分度明显的彩色胶囊徽章（例如输入采用青/蓝色系、输出采用暖琥珀/珊瑚色系，不再使用 `·` 分隔）突出显示当前算法的输入与输出节点名。
- **纯控件右栏与单处执行环境**：`GlobalControls.vue` 删除算法标题、简介、输入/输出和 `执行环境` 文本，仅保留分组参数控件；执行环境标识仅保留在顶部 Toolbar 最右侧（`浏览器 CPU`）。

### 5. 紧凑参数控件与全工作台控件样式统一、防拉伸

- **小标题内联数值输入**：在 `OperationInspector.vue` 中，对同时具有范围 `Slider` 与精确数值输入的字段，渲染单行 `.field-header`（左 `<label>` + 右紧凑 `NumberParameter`，固定宽度如 `4.75rem–5.25rem`），下方紧贴 `<Slider>`；通过调小滑块边距与字段间距显著降低右栏纵向高度。
- **少选项全部直出**：`OperationInspector.vue` 将少量离散选项直接展示为按钮组（`SelectButton`）的阈值放宽至覆盖工作台中的常见离散参数（如 `choices.length <= 6`，从而覆盖 6 个边缘核选项，支持换行）。详情区内的离散切换（`PipelineDataView` 的 `SelectButton`）继续保持直出，不回退为 `<select>`。
- **统一工作台控件与数据表样式**：为 `PixelEvidence.vue`、`NumericArtifact.vue`、`CacheManagement.vue` 内所有原生 `<button>`、`<input type="number">`、`<input type="checkbox">` 赋予统一的主题控件样式（`.wb-btn`、`.wb-cell-btn`、`.wb-input`、`.wb-checkbox`）；同时彻底重整 `NumericArtifact.vue` 与 `PixelEvidence.vue` 中所有 `<table>` 的样式——清理无效 `var(--color-border, #d9cfc0)` 及旧暖橙高亮色（`#f4cfb5`、`#f5cfb6`、`#f8eee3`），在工作台共享规则下统一赋予圆角滚动容器、冷灰蓝 1px 网格线（`var(--color-line)`）、`var(--color-stage)` 浅灰蓝固定表头、柔和行悬停，以及与主主题 `#255c99` 协调的当前行/中心格/前缀高亮色，消除任何未样式化或不协调的表格外观。
- **杜绝详情按钮被拉伸**：
  - `.detail-images` 设置 `align-items: start;`；
  - `.data-view`、`.pixel-evidence`、`.numeric-artifact` 设置 `align-content: start;`；
  - 所有独立触发按钮（「定位首个保留点」「定位首个关键点」「定位首个候选」「定位区域内的强边缘」「查看该像素的表项」）显式设置 `justify-self: start; align-self: start; width: fit-content;`（或置于 `display: flex; align-items: center;` 容器内），确保无论同一行右侧或左侧存在多高的预览卡片，按钮都保持自身自然宽高。

### 6. 选择素材弹窗空白退出与默认素材自动加载

- **遮罩退出**：在 `PipelineWorkspaceSession.vue` 中为「选择素材」弹窗与「缓存管理」弹窗设置 `:dismissable-mask="true"`（以及支持 Esc 关闭），并在 `@after-hide` 时安全归还焦点到触发按钮，不修改当前已选有效素材。
- **默认输入加载逻辑**：在 `restoreMedia()` 中：
  1. 若存在 `database` 且通过 `categorySamples.get(id)` 获取到有效记录（或显式传入 `id`），保持现有恢复逻辑与最近兼容运行状态恢复；
  2. 若未传 `id` 且当前 category 尚无已保存记录（`categorySamples.get()` 返回 `undefined`）——或无持久化库但存在分类 demo——则定位当前 category 绑定的 `demoSampleIds`（由 `categorySamples(categoryId, demoSampleIds)` 解析）中首个满足 `type === 'image'` 且符合当前算法契约的 demo；
  3. 通过 `fetch(demo.url)` 获取二进制并验证解码尺寸后设为当前 `source`（metadata 标明 `source: 'asset', asset: demo.id, label: demo.name`），**不调用** `categorySamples.save()`（不将默认 demo 写入「我的素材」用户库），**不自动运行**算法（保持「待运行」状态等待用户点击运行或调整参数），仍尝试按 `demo` 标识恢复兼容当前状态（如有）；
  4. 遵守 `selectionRevision` 竞态保护：若默认 demo 加载期间用户手动选择了素材或切换了实验，丢弃迟到默认结果；若 `fetch` 或解码失败，给出清晰可理解的非阻塞提示，运行按钮保持禁用，允许用户点击「选择素材」手动选择。

### 7. 离线只读代码高亮（`highlight.js`）

- 引入 `highlight.js` 作为前端依赖，新增 `frontend/src/workspace/codeHighlight.ts`，仅导入 `highlight.js/lib/core` 与 `highlight.js/lib/languages/javascript`（避免打包几十种无用语言定义），注册 `javascript`（及 `js` 别名）。
- `StepExplanation.vue` 将 `formatTemplate(code.source, values)` 传入高亮函数输出 `<pre class="hljs-code"><code class="hljs">...</code></pre>`；若遇到未注册语言名则安全转义 HTML 输出纯文本。
- 在 `workbench.css` 中编写适配工作台配色的高对比度本地 `.hljs-*` 词法着色规则，离线构建完全自包含。

### 8. 前后端边界与执行环境

所有改动均局限于前端（`frontend/src/app/theme.ts`、`frontend/src/app/base.css`、`frontend/src/workspace/` 与 `frontend/package.json` 新增 `highlight.js`），不涉及 FastAPI 后端 API、OpenCV.js 4.12 算子实现或 GPU 路径。所有算法继续在浏览器 CPU（OpenCV.js WASM）运行；GPU 验证不适用，浏览器 CPU 验收不记为 GPU 通过。

## Risks / Trade-offs

- **[斜切伪 3D 层板在极宽流程（如 Gabor 四分支、特征融合）下仍可能超出窄容器]** → 层板压窄到 `72–96px` 且算子为紧凑图标后，大部分流程可在常规桌面视口内完整呈现；极端宽度通过容器 `overflow-x: auto` 平滑横向浏览兜底，不再依赖复杂缩放工具条。
- **[移除底部独立「当前输入与结果」对照区后，部分测试或用户习惯需适应]** → 流程图首尾输入/输出层板直接显示真实缩略图，且点击即可在图下方展开完整详情；测试同步更新为通过流程图首尾节点与下方详情断言原图/输出。
- **[首次进入自动加载默认 demo 发起 `fetch('/samples/...')` 在无全局 mock 的单测中可能被拒绝]** → 在无 `database` 或无 `fetch` 环境提供温和降级，或在默认样例加载失败时仅设置非阻塞提示而不中断挂载，保证组件单测与离线环境均稳健。
- **[新增 `highlight.js` 依赖]** → 严格通过 `highlight.js/lib/core` + 单语言按需注册控制体积，不引入全量包，不发起网络请求。

## Migration Plan

无需变更 IndexedDB 键名与数据结构；现有 `user-sample:v2:`、`category-selected:`、`current:v2:`、`cache:v2:` 记录继续无缝工作。若需要回退界面版本，仅回退前端工作台组件变更即可，存储数据不受影响。
