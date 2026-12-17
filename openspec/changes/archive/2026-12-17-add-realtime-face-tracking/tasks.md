## 1. 后端人脸检测与多目标追踪子包实现

- [x] 1.1 创建 `backend/tracking/` 包结构及 `registry.py` / `prepare_models.py`：
  - 定义 `YuNet`（`face_detection_yunet_2023mar.onnx`）的离线下载、SHA-256 校验、`CV_MODEL_DIR` 覆盖、`--verify-only` 与 `--dir` 参数，以及内置 `Haar`（`cv2.data.haarcascades + "haarcascade_frontalface_default.xml"`）能力定义。验收：`uv run --no-sync python -m tracking.prepare_models --verify-only` 在权重就绪时通过校验；缺权重时清晰报错且 Haar 状态保持就绪。
- [x] 1.2 实现 `backend/tracking/mot.py` 与 `backend/tracking/service.py`：
  - 封装 `YuNetDetector`（`cv2.FaceDetectorYN`，返回 bbox + score + 5 关键点）与 `HaarDetector`（`cv2.CascadeClassifier`，返回 bbox）；
  - 封装基于 `cv2.KalmanFilter`（8 维状态 `[cx, cy, w, h, vx, vy, vw, vh]`）与 `scipy.optimize.linear_sum_assignment` IoU 匹配的多目标追踪器，同时支持 `ByteTrack`（高/低分双阶段关联）与 `SORT`（单阶段关联）；
  - 实现跳帧检测间隔 `detectInterval` 逻辑（非检测帧仅执行 Kalman `predict()` 并标记 `predictedOnly: true`）、参数热更新及并发安全的会话管理器（带 TTL 自动清理与上限淘汰）。验收：构造模拟连续帧运动与短时遮挡/低分帧序列测试，验证 `ByteTrack` 比 `SORT` 在低分遮挡帧保持相同 `Track ID`，`reset()` 后 ID 与状态正确重置。
- [x] 1.3 实现 `backend/tracking/router.py` 并在 `backend/main.py` 挂载：
  - 提供 `GET /api/tracking/models`、`GET /api/tracking/samples`（含本地示例视频静态挂载）、`POST /api/tracking/sessions`、`POST /api/tracking/sessions/{sessionId}/frame`、`POST /api/tracking/sessions/{sessionId}/reset`、`DELETE /api/tracking/sessions/{sessionId}`；
  - 对未知/过期会话、缺 YuNet 权重、无效参数与损坏帧图像返回结构化 HTTP 错误与中文提示。验收：通过 `FastAPI TestClient` 完整覆盖上述接口及错误分支。
- [x] 1.4 准备本地演示短视频样例存入 `backend/samples/tracking/`（提供来源说明或可复现样例，保证清晰单/多人脸连续运动，无外网可离线播放）。验收：`GET /api/tracking/samples` 列出至少 1 个本地短视频并可完整读取播放且成功检出人脸与轨迹。

## 2. 前端导航、首页集成与追踪 API 客户端

- [x] 2.1 在 `frontend/src/api/tracking.ts` 定义类型安全的请求接口与数据契约（模型状态、样例列表、会话创建/逐帧推理/重置/释放），复用 `localJson`。验收：`vue-tsc --noEmit` 类型检查零报错。
- [x] 2.2 更新路由与站点导览（`frontend/src/app/router.ts`、`frontend/src/pages/HomePage.vue`、`frontend/src/pages/home/ExperimentCard.vue`、`frontend/src/pages/home/VisionScene.vue`、`frontend/src/pages/AboutPage.vue`）：
  - 新增一级实验路由 `/experiments/tracking`（`name: 'tracking'`，标题「实时人脸追踪」），并在导航栏、窄屏菜单、首页卡片（桌面 3×2 网格）与关于页（列出 YuNet / Haar / ByteTrack / SORT 调用与本地后端位置）完整呈现。验收：更新并运行 `tests/app/AppShell.test.ts` 与 `tests/app/pages.test.ts` 验证 6 大实验入口导航与关于页正常渲染。

## 3. 实时人脸追踪工作台页面、逐帧流管线与教学区

- [x] 3.1 新建实时工作台页面及核心流式组件（`frontend/src/pages/TrackingPage.vue` 与 `frontend/src/workspace/tracking/` 等模块化组件）：
  - 支持三大输入模式切换：「内置短视频」（默认推荐并可一键播放）、「上传视频」（支持本地 MP4/WebM 文件，校验类型）与「摄像头实时」（`navigator.mediaDevices.getUserMedia`）；
  - 统一逐帧 Canvas 采集（长边自动限幅至 640 px）、单飞行 HTTP 请求调度（防背压延迟）与高精度画布叠加绘制（彩色追踪框、`#ID + 置信度`徽标、5 关键点、历史轨迹折线与实时 FPS/分项耗时）；
  - 完善异常处理与生命周期清理：无设备/权限拒绝/YuNet 缺失给出明确中文引导，拖动视频进度/重播/换源自动 `/reset`，切出或卸载组件立即关闭摄像头轨道与 `DELETE` 会话。
- [x] 3.2 重排实时扩展页。桌面视频与右侧可折叠参数栏同屏，播放控制、输入源和紧凑指标邻近画面，下方架构与详情通栏。复用全站主题、分段选择、滑块与数值输入、显示开关。补组件单测验证参数热调、条件显示、折叠与快捷定位，保持三种输入和暂停操作可用。

## 4. 单元测试、文档同步与端到端验收

- [x] 4.1 编写完备的后端测试 `backend/tests/tracking/`（覆盖 YuNet/Haar 检测、ByteTrack vs SORT 遮挡保持、跳帧预测、会话生命周期、权重缺失回退及 API 契约）并运行 `cd backend && uv run --no-sync pytest`。验收：全部后端测试用例 100% 通过。
- [x] 4.2 编写前端组件与逻辑单测 `frontend/tests/workspace/TrackingWorkspace.test.ts`（覆盖三模式切换、视频帧驱动请求与叠加绘制、权限拒绝/缺权重报错、SORT 隐藏低分阈值、seek 重置与卸载停止媒体流轨道），并运行 `cd frontend && npx vitest run --maxWorkers=4 && npm run build`。验收：全量前端单测与生产构建零失败。
- [x] 4.3 更新项目文档 [README.md](README.md)、[backend/API.md](backend/API.md)、[backend/ALGORITHMS.md](backend/ALGORITHMS.md) 与 [docs/platform-algorithms.md](docs/platform-algorithms.md)，补充 `backend/tracking/` 接口契约、YuNet 权重准备及实时人脸追踪模块说明。
- [x] 4.4 本地启动前后端（含真实 YuNet 权重准备与内置视频样例），在桌面与窄屏下通过浏览器实测：
  - 验证首页 6 卡网格与顶栏 6 入口、切换 `/experiments/tracking` 无闪烁、内置短视频实时检测追踪稳定输出 `Track ID` / 5 关键点 / 轨迹与 FPS；
  - 实测切换 Haar / SORT、调节参数、拖动进度重置轨迹、无摄像头/权限拒绝提示及离开页会话释放，确认控制台与网络请求零未预期报错。

## 5. 架构可视化与摄像头暂停定格补充

- [x] 5.1 将 TrackingArchitecture 改为现有 PipelineGraph 的展示适配，复用 ELK、Three.js 和降级视图。核对本地 YuNet 模型与 Haar 调用并分别建图。单测覆盖多尺度分支、检测输出、阶段默认值、开合重连、正交连线与标签避让。保留独立实时调度。
- [x] 5.2 在 [TrackingPage.vue](../../../frontend/src/pages/TrackingPage.vue) 中为「本地摄像头」模式新增独立「暂停画面 / 继续追踪」控制：
  - 点击「暂停画面」停止抽帧与在途请求并冻结 `<video>` 最后一帧画面，保留 Canvas 叠加层（边框、`Track ID`、5 关键点、历史轨迹）与「实时轨迹明细」表；暂停期间切换关键点/轨迹开关即时重绘最后一帧；
  - 点击「继续追踪」直接恢复采集与追踪且无需重新申请摄像头权限；暂停状态下点击「停止摄像头」、切换输入模式或离开页面仍立即释放 `MediaStreamTrack` 并销毁追踪会话。
- [x] 5.3 接入历史轨迹预测、ByteTrack 双阶段与 SORT 单阶段关联、轨迹更新和跳帧旁路。补单测覆盖四种组合、纯预测与零检测的区别、切换配置后旧响应隔离，以及连续帧不重排或重置选中项。保留原摄像头暂停、恢复与释放回归。
- [x] 5.4 完成下列新增任务后复验。运行后端 `uv run --no-sync pytest`、前端 `npx vitest run --maxWorkers=4` 与 `npm run build`，全部通过后记录结果。使用真实内置视频验证本机 CPU 执行，注明摄像头实测或模拟范围，本变更没有 GPU 路径。

## 6. 节点讲解与扩展页验收

- [x] 6.1 复用步骤详情区，逐节点提供原理、公式或方法示意、本地高亮代码与可视化。补单测核对每项控件的解释、绑定和同色高亮，验证未返回的网络激活与关联矩阵清楚标注为示意。
- [x] 6.2 将轨迹明细归入输出可视化，提供状态栏快捷入口。补单测验证 ID 同色、活跃与缓冲状态、分数、命中数、坐标、空结果与暂停重绘。查看节点、开合和跳转均不额外请求推理或重置会话。
- [x] 6.3 桌面浏览器验收视频与主要控件同屏、参数栏独立滚动与折叠、指标稳定、四种模型组合切换、阶段开合及轨迹明细定位。检查画布与连线无交叉遮挡、无未预期控制台错误。
- [x] 6.4 在 390×844 视口验收单列顺序、图表可读、无页面横向溢出。验证键盘焦点、减少动效、摄像头暂停继续及离页释放，确认连续帧不中断阅读。
- [x] 6.5 更新 README 的扩展页操作与讲解说明，记录真实产物和示意的边界，并在验收记录中列明测试环境、结果与未实测项。

## 7. 左侧架构与演示双路由拆分及全宽布局

- [x] 7.1 拆分路由 [router.ts](../../../frontend/src/app/router.ts) 并精简 [TrackingSidebar.vue](../../../frontend/src/workspace/tracking/TrackingSidebar.vue)：
  - `/experiments/tracking` 重定向至 `/experiments/tracking/architecture`，并新增 `/experiments/tracking/demo` 子路由；
  - 左侧可折叠侧栏仅保留「网络架构」与「演示」两项路由入口（桌面 `216px` ↔ `44px`，窄屏使用 `Drawer` 抽屉）。
- [x] 7.2 抽离独立演示舞台 [TrackingDemoStage.vue](../../../frontend/src/workspace/tracking/TrackingDemoStage.vue) 并重构 [TrackingPage.vue](../../../frontend/src/pages/TrackingPage.vue)：
  - 整页宽度对齐 [PipelineWorkspace.vue](../../../frontend/src/workspace/PipelineWorkspace.vue)（`max-width: 1800px`、三栏网格 `library / output / inspector`）；
  - 架构子路由复用 `.algo-header` + `PipelineGraph` + `StepDetailPanel`，不渲染视频区；演示子路由单独展示放大后的视频/摄像头追踪画面与轨迹明细表，不渲染网络架构图；离开演示路由立即销毁媒体流与后端会话。
- [x] 7.3 更新 [TrackingWorkspace.test.ts](../../../frontend/tests/workspace/TrackingWorkspace.test.ts) 覆盖双子路由跳转、左栏两项及折叠/窄屏抽屉、视图互斥隔离、模型参数跨视图保留与回归测试。
- [x] 7.4 运行 `cd backend && uv run --no-sync pytest`、`cd frontend && npx vitest run --maxWorkers=4 && npm run build`，并在桌面（`1440×900`）与窄屏（`390×844`）浏览器完成全宽、双路由切换、放大视频与零报错验收。

## 8. 左侧双分组四架构拆解与静态示例演算可视化

- [x] 8.1 拆分五子路由与左侧双分组侧栏：
  - 更新 [router.ts](../../../frontend/src/app/router.ts)：`/experiments/tracking` 重定向至 `/experiments/tracking/yunet`，新增 `/experiments/tracking/yunet`、`/haar`、`/bytetrack`、`/sort` 与 `/demo` 路由；
  - 更新 [TrackingSidebar.vue](../../../frontend/src/workspace/tracking/TrackingSidebar.vue)：按「人脸检测」（`YuNet`、`Viola-Jones Haar`）与「目标追踪」（`ByteTrack`、`SORT`）两组，加上底部分割线与「实时演示」，对齐全站树状分组视觉风格（含桌面 `216px` ↔ `44px` 折叠与窄屏 `Drawer`）。
- [x] 8.2 拆分独立流程图并按视图裁剪右侧参数栏：
  - 重构 [trackingPipeline.ts](../../../frontend/src/workspace/tracking/trackingPipeline.ts)，分别生成 4 张独立聚焦的 3D 流程图（YuNet、Haar、ByteTrack、SORT），不再将检测与追踪串在同一长图中；
  - 更新 [TrackingPage.vue](../../../frontend/src/pages/TrackingPage.vue) 右侧参数栏：四个架构页隐藏检测/追踪切换器并仅保留各自算法相关的参数控件；`实时演示` 页保留完整 2×2 检测/追踪切换、全部超参数与叠加开关及放大视频舞台。
- [x] 8.3 新增静态示例演算数据与节点可视化组件（`trackingExamples.ts` / `TrackingExampleViz.vue`，接入 [TrackingArchitecture.vue](../../../frontend/src/workspace/tracking/TrackingArchitecture.vue)）：
  - **YuNet**：`640×360` 固定候选框 SVG 与表格、多尺度特征尺寸表（`P3/P4/P5`）、预测头分数拆解，随 `scoreThreshold` 实时重算候选保留/NMS 状态；
  - **Haar**：`4×4` 积分图代入算式、多尺度滑窗级联早退漏斗与合并框分数筛选（随 `scoreThreshold` 实时更新）；
  - **ByteTrack & SORT**：共用「双人脸运动 + `#2` 短时遮挡得分 `0.32`」连续帧固定样例，随 `scoreThreshold`、`lowScoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval` 实时重算 Kalman 预测、IoU/代价矩阵、ByteTrack 低分挽救 vs SORT 单阶段舍弃对照及跳帧旁路状态；
  - 所有节点可视化均明确标注为「示例演算」。
- [x] 8.4 更新与补充前端单测（[TrackingWorkspace.test.ts](../../../frontend/tests/workspace/TrackingWorkspace.test.ts) 与路由测试），覆盖 5 子路由跳转与守卫、左侧双分组渲染与折叠/抽屉、4 架构独立节点集合、右侧参数按视图裁剪、示例演算随调参实时变化及演示页全量回归。
- [x] 8.5 运行 `cd backend && uv run --no-sync pytest`、`cd frontend && npx vitest run --maxWorkers=4 && npm run build`，并在桌面（`1440×900`）与窄屏（`390×844`）浏览器完成全宽、5 子路由、示例演算调参联动与演示页零报错验收。
