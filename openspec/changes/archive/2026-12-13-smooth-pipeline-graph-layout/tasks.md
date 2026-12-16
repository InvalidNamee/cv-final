# Tasks

## 1. 加载不闪烁

- [x] 1.1 修改 `frontend/src/workspace/pipeline/PipelineGraph.vue`：去掉渲染用占位布局，`activeLayout` 仅在 ELK 结果就绪后更新，重算期间保持上一帧；同一帧内多次触发合并为一次，布局签名未变则跳过；首次渲染保持固定高度并淡入。验收标准：在 `frontend/tests/workspace/PipelineGraph.test.ts` 中断言挂载后到 ELK 完成前不渲染任何 `[data-node]`、布局完成后一次性出现；`runtimeSizing` 连续变化时 `computeElkLayout` 只被调用一次且 `activeLayout` 更新次数不多于一次。
- [x] 1.2 ELK 异常时回退到占位布局并在画布内给出简短错误提示。验收标准：新增测试模拟 `computeElkLayout` 抛错，画布仍显示节点与提示文案，无未捕获异常。
- [x] 1.3 浏览器验收：用 `http://localhost:5173/experiments/classification/resnet18` 刷新 5 次并逐帧录屏或每 50ms 采样节点坐标。验收标准：同一节点 `left/top` 在加载过程中不变化，首帧无节点跳变，0 控制台报错。

## 2. 模块框互不重叠

- [x] 2.1 修改 `frontend/src/workspace/pipeline/elkLayout.ts`：展开模块的成员使用 ELK 分区（`elk.partitioning`）占据连续层段，存在展开模块时加大层间距，模块框由成员外扩得到并保证互不重叠（层级容器方案实测会破坏主干对齐，见 design.md）。验收标准：`frontend/tests/workspace/elkLayout.test.ts` 新增用例，对 `resnet18` 全部展开与部分展开断言任意两个模块框不相交、每个模块框完整包住其成员与标题栏、非成员节点不落入任何模块框内。
- [x] 2.2 校验层级布局下跨模块连线的坐标偏移与正交性。验收标准：既有的正交、末段与不穿过非端点节点断言在 `resnet18`、`googlenet`、`mobilenet-v3`、`vit` 全部展开/全部收起/默认折叠三种状态下通过；依赖旧坐标的断言同步更新。

## 3. 箭头完整可见

- [x] 3.1 修改 `elkLayout.ts` 与 `tensorSizing.ts`：节点边界使用可视盒，产物端末段最小长度提高到容纳完整箭头尖（约 18px），算子两侧保留间距；模块框内边距大于箭头长度。验收标准：`elkLayout.test.ts` 断言每条进入数据产物的连线末段 `>= 18px`，且箭头尖区域与任何节点盒、模块框边线不相交（含 `+`、`‖` 之后的连线）。
- [x] 3.2 修改 `frontend/src/workspace/pipeline/threeScene.ts` 与 `PipelineGraph.vue` 的 SVG 降级图：箭头锥体必绘制，线末端回缩与 `marker` 的 `refX` 同步；框边线绘制在连线之下。验收标准：`frontend/tests/workspace/threeScene.test.ts` 断言每条产物端连线都有一个锥体且其顶点落在目标节点边缘；`PipelineGraph.test.ts` 断言降级图中带 `marker-end` 的路径末端与节点边缘距离符合布局约定。
- [x] 3.3 浏览器验收：展开 ResNet-18 `Layer 2.0`（含 1×1 投影）与 `Layer 4.1`，放大到 200% 检查 `+` 之后与模块出口处的箭头。验收标准：所有箭头尖完整可见，未被算子、节点或模块框边遮挡。

## 4. 展开与收起过渡动画

- [x] 4.1 在 `PipelineGraph.vue` 增加布局过渡：按 `key` 对节点、模块框与连线点做约 280ms 的缓动插值，新增节点从所属模块卡片处伸出并渐入，消失节点向模块卡片收拢并渐出，减少动效时直接切换；过渡中再次触发折叠操作时以当前插值状态作为起点。验收标准：`PipelineGraph.test.ts` 用假定时器断言展开后中间帧节点位置介于旧新位置之间、结束后等于新布局；开启 `data-reduced-motion` 时没有中间帧；过渡中连续点击不产生跳变或残留节点。
- [x] 4.2 修改 `threeScene.ts` 使过渡期间只更新已有对象的位置与路径而不整体重建，并保持资源释放行为不变。验收标准：`threeScene.test.ts` 断言连续多次更新后几何体与材质数量不增长，卸载后全部释放。
- [x] 4.3 浏览器验收：在 ResNet-18 上依次执行单个模块展开/收起、全部展开、全部收起，并在「减少动效」开启时重复一次。验收标准：过渡流畅无节点瞬移、过渡时长不超过 400ms，开启减少动效后无过渡，帧耗时无明显卡顿（单帧 < 33ms 的占比 ≥ 95%）。

## 5. 全量回归

- [x] 5.1 运行 `npm --prefix frontend run build`（含 `vue-tsc --noEmit`）与 `npm --prefix frontend test`。验收标准：类型检查、构建与全部测试 100% 通过。
- [x] 5.2 在 `1440×900` 与 `390×844` 视口抽检 `/experiments/classification/resnet18`、`googlenet`、`mobilenet-v3`、`vit` 与 `/experiments/classic`（`canny`）及 `/experiments/features`（`gabor-bank`），并分别在有 WebGL 与禁用 WebGL 的环境各看一次。验收标准：无闪烁、无框重叠、箭头完整、折叠展开动画正常，0 控制台/页面报错（本变更为纯前端视图调整，不涉及后端与 GPU 路径，无需更新交付文档）。

## 6. 矩阵朝向与标签避让

- [x] 6.1 在 `tensorSizing.ts`、`threeScene.ts` 和 `PipelineGraph.vue` 统一矩阵右侧面与降级图的投影。补充尺寸与投影单测，验证默认及复位视角的边方向、未知尺寸占位和 2×3 矩阵的 3∶2 比例。
- [x] 6.2 在 `elkLayout.ts`、`tensorSizing.ts` 和 `PipelineGraph.vue` 分别计算图形和多行标签占位。补充布局和组件单测，验证标签不盖住张量、相邻标签有间距、多输出分支绕开算子标签、主干水平且箭头完整。
- [x] 6.3 运行前端单测和构建，用 Playwright 在截图对应的 748×904 视口分别检查 WebGL 和 SVG。对照 `/experiments/basic/geometric-normalize` 的实际仿射矩阵和分支，以及 `/experiments/classification/resnet18` 展开 Layer 4.1 后的主路径残差、捷径与输出，确认朝向、比例和标签避让符合规格。

## Browser verification — 2026-12-13

- 4.3 复测通过。Playwright 在 1440×900 的 ResNet-18 页面采样，单模块展开和收起各 292ms，全部展开 292ms、全部收起 325ms。低于 33ms 的帧占比分别为 100%、100%、96.30%、96.67%。开启站内减少动效后均只切换一次，无残留节点。原始数据保存在 `output/playwright/dec13/performance.json`。
- 6.3 通过。前端 309 项测试及生产构建通过。Playwright 在 748×904 下分别检查 WebGL 和 SVG，实际运行几何归一化，确认仿射矩阵方向和比例、两路箭头及标签间距。ResNet-18 展开的 Layer 4.1 主路径、捷径与输出标签均位于张量下方。截图保存在 `output/playwright/dec13/`。

## Browser verification — 2026-12-10

- **4.3 未通过**：Playwright 对 ResNet-18 的单模块展开/收起、全部展开/收起分别逐帧采样，再开启站内减少动效重复。正常动画持续约 283–300ms；减少动效时均仅发生一次布局切换、无中间帧，结束后无残留节点。单模块两项低于 33ms 的帧占比均为 100%，全部展开为 87.5%，全部收起为 93.75%，后两项未达到 95% 门槛，因此保留未勾选。
- **5.2 未通过**：完成六个流程 × 两种视口 × WebGL/禁用 WebGL 共 24 组检查，并执行全部展开与全部收起。所有组合均无模块框重叠、无残留节点、无页面或控制台错误；SVG 产物端箭头末段最短为 32px。但 GoogLeNet、MobileNetV3-Large 和 ViT-B/16 全部展开后，WebGL 图左侧部分图形与连线缺失，DOM 标签仍在；相同位置在 SVG 降级图中可见，因此保留未勾选。
- **实际路由**：分类模型使用 `mobilenet_v3_large` 与 `vit_b_16`，Canny 使用 `/experiments/basic/canny`，Gabor 使用 `/experiments/features/gabor-bank`，其余按当前注册的算法路由访问。
- **验收环境与证据**：Playwright CLI + Chrome for Testing，本地前后端均启动，视口为 1440×900 / 390×844；结果与截图保存在 `output/playwright/smooth-pipeline-graph-layout/`，详见 `report.md`、`results.json`、`performance.log` 及四组矩阵日志。首次发现后端未启动导致的 502 后，启动已有后端并重新执行正式检查；正式结果均为 0 错误。
