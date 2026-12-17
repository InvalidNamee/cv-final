## Why

平台当前已覆盖基础处理、特征匹配、分类、分割与检测五个静态单图/单帧工作台，缺少能够展示跨帧状态关联与实时视频流交互的视觉任务。呼应 [作业开发需求](../../docs/hw.md) 第 2.2 节的扩展建议以及 [算法分类整理](../../docs/algorithm-taxonomy.md) 第 6、7 章的人脸检测与多目标跟踪内容，本次新增「实时人脸追踪」独立扩展页，通过本机摄像头实时追踪与视频流演示，让课堂演示与算法讲解更加直观生动。

## What Changes

1. **新增独立实时工作台入口**：
   - 新增一级路由 `/experiments/tracking`（「实时人脸追踪」），并在顶栏、首页（6 卡 3×2 网格与任务图示）和关于页同步接入，与既有静态 DAG 工作台解耦，同时按 [平台规划](../../docs/platform-algorithms.md) 为后续 `backend/face/` 人脸识别保留扩展位。
2. **新增本地人脸检测与多目标追踪后端子包（`backend/tracking/`）**：
   - 复用环境已安装的 `opencv-contrib-python-headless`（4.14.0）与 `scipy`，实现轻量会话制逐帧检测与追踪：
     - **人脸检测器**：主推 **YuNet**（`cv2.FaceDetectorYN`，输出人脸框、置信度与 5 个面部关键点，离线权重 `face_detection_yunet_2023mar.onnx` 经 SHA-256 校验从 `backend/models/` / `CV_MODEL_DIR` 加载），支持切换内置 **Viola-Jones Haar 级联**（`cv2.CascadeClassifier`，零额外权重文件）作实时对比。
     - **多目标追踪器**：支持 **ByteTrack**（Kalman 匀速预测 + 高分/低分双阶段 IoU 匈牙利关联）与 **SORT**（Kalman 预测 + 单阶段高分关联），为每个人脸维持稳定 `Track ID`、历史中心轨迹与丢失缓冲计数。
   - 新增 `/api/tracking/{models,samples,sessions}` 接口、权重准备脚本 `backend/tracking/prepare_models.py` 及内置短视频演示样例 `backend/samples/tracking/`。
3. **新增统一逐帧流式前端工作台**：
   - **双源共用管线**：本机摄像头（`getUserMedia`）与本地视频上传 / 内置短视频共用浏览器 Canvas 采样 + 单飞行请求流式后端推理，实时叠加框、5 关键点、稳定 ID、运动轨迹、FPS、单帧总耗时与检测/追踪分项耗时。摄像头模式下支持独立暂停/继续以定格观看最后一帧画面、叠加标注与轨迹明细而不释放摄像头权限，同时在停止摄像头、切换输入源或离开页面时立即释放硬件轨道与服务端会话。
   - **左侧双分组四架构 + 实时演示拆分**：在工作台左侧可折叠导航栏（[TrackingSidebar.vue](../../../frontend/src/workspace/tracking/TrackingSidebar.vue)）按全站分组风格拆为两组架构与一项独立演示，分别推送对应路由（`/experiments/tracking` 默认重定向至 `/experiments/tracking/yunet`）：
     - **人脸检测组**：`YuNet`（`/experiments/tracking/yunet`）、`Viola-Jones Haar`（`/experiments/tracking/haar`）；
     - **目标追踪组**：`ByteTrack`（`/experiments/tracking/bytetrack`）、`SORT`（`/experiments/tracking/sort`）；
     - **分割线 + 实时演示**：`实时演示`（`/experiments/tracking/demo`）。
     - **4 个架构子路由**：各自渲染聚焦的 3D `PipelineGraph` + `StepDetailPanel`（不耦合另一半流程，也不显示视频）；右侧栏隐藏检测/追踪切换器并仅展示该架构自身的参数；每个节点的「可视化」内置静态但随右侧参数实时重算的**「示例演算」**数据（与真实帧推理严格区分）。
     - **实时演示子路由**：独立拎出放大后的视频与摄像头追踪舞台和实时轨迹明细表（不渲染网络架构图），右侧保留完整的 `YuNet/Haar × ByteTrack/SORT` 组合切换、全部热调参数与叠加开关。
4. **统一扩展页布局与讲解**：整体对齐全站工作台 `max-width: 1800px` 宽幅三栏布局；左右栏均支持折叠与窄屏抽屉/顺排，演示页保留已调参数，离开演示路由或关闭摄像头时自动停止轨道与释放后端会话。

### 范围内（In Scope）

- **项目选做扩展**：独立「实时人脸追踪」工作台（`/experiments/tracking`）及 `backend/tracking/` 子包，面向多目标人脸检测与跨帧追踪演示（无摄像头环境下可通过上传视频及内置短视频完整验收）。
- 全站一致主题样式与可访问性支持（响应「减少动效」开关、键盘焦点与错误提示）。

### 范围外（Out of Scope）

- 本轮展示优化不改追踪接口、推理与会话调度，不接入静态实验执行或缓存，不新增可视化依赖，不额外采集网络内部激活。

- 不包含 1:N 人脸身份库注册与识别（SFace 身份检索留给后续独立 `backend/face/` 扩展）。
- 不包含单目标 KCF / CSRT 手动 ROI 框选模式。
- 不包含后端整段离线视频转码导出处理或云端流媒体推流服务。

## Capabilities

### New Capabilities

- `realtime-face-tracking`: 提供基于本地摄像头、上传视频与内置短视频的实时人脸检测（YuNet / Haar）与多目标追踪（ByteTrack / SORT）服务、浏览器统一逐帧流式画布叠加、摄像头暂停定格观看最后一帧、实时参数热调、动态网络与追踪架构图、轨迹明细及配套「原理 / 代码 / 可视化」讲解规范。

### Modified Capabilities

- `workbench-navigation`: 新增「从工作台进入实时人脸追踪」入口要求，并更新首页 3×2 卡片导览、主导航与关于页分区规范以纳入第六项扩展实验页。

## Impact

- **后端**：新增 `backend/tracking/`（注册表、权重准备脚本、YuNet/Haar 检测与 Kalman+ByteTrack/SORT 追踪器、会话管理与 FastAPI 路由）、`backend/main.py` 挂载路由、`backend/samples/tracking/` 本地短视频样例、`backend/tests/tracking/` 单元测试。不新增任何重型 Python 第三方包。
- **前端**：新增 `frontend/src/api/tracking.ts`、`frontend/src/pages/TrackingPage.vue`、左侧分组路由导航栏 `TrackingSidebar.vue`、独立放大视频演示组件 `TrackingDemoStage.vue`、架构与静态示例演算模块（`TrackingArchitecture.vue`、`trackingPipeline.ts`、`trackingExamples.ts`、`TrackingExampleViz.vue`、`trackingExplanation.ts`、`overlayDraw.ts`）；更新 `frontend/src/app/router.ts`（新增 `/experiments/tracking/{yunet,haar,bytetrack,sort,demo}` 5 个子路由）、`frontend/src/pages/HomePage.vue`、`frontend/src/pages/home/ExperimentCard.vue`、`frontend/src/pages/home/VisionScene.vue`、`frontend/src/pages/AboutPage.vue`；新增与更新 `frontend/tests/` 对应测试。
- **文档**：同步更新 `README.md`、`backend/API.md`、`backend/ALGORITHMS.md` 与 `docs/platform-algorithms.md`。
