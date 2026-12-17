## Context

现有实验平台已落地五大静态单图工作台（`basic`、`features`、`classification`、`segmentation`、`detection`），其核心执行模型基于「静态拓扑 + 单次运行缓存」，并不适合需要毫秒级连续画面渲染与跨帧目标状态维持的实时视觉任务。
结合 `docs/hw.md` 第 2.2 节扩展方向与 `docs/algorithm-taxonomy.md` 第 6–7 章、以及 `docs/platform-algorithms.md` 第 8–10 节的规划，环境后端（`opencv-contrib-python-headless 4.14.0` + `scipy`）已原生具备 `cv2.FaceDetectorYN`、`cv2.CascadeClassifier`、`cv2.KalmanFilter` 与 `scipy.optimize.linear_sum_assignment`。在此基础上构建独立扩展页 `/experiments/tracking`（后端独占 `backend/tracking/`），既可复用静态工作台的展示组件并保持实时执行独立，也能为后续 `backend/face/` 身份识别保留独立扩展边界。

## Goals / Non-Goals

**Goals:**
- 在不引入任何重型依赖的前提下，提供开箱流畅的本机 CPU 实时多人脸检测（YuNet + Haar）与跨帧多目标追踪（ByteTrack + SORT）。
- 让本地摄像头与上传/内置视频共用同一套浏览器逐帧流式管线，支持运行/播放期间热调参数，画面与轨迹明细实时更新；摄像头模式支持独立暂停/继续以定格观察最后一帧画面及叠加标注。
- 严格遵循全站工作台外观规范（统一 PrimeVue / CSS 变量样式、零裸原生元素）、讲解三要素与参数闭环要求，并通过与当前模型状态联动的网络与追踪架构图直观呈现检测 backbone 与 MOT 关联路径。
- 提供内置本地短视频与完备离线权重校验机制，确保在无外网与无物理摄像头环境下仍能完成全链路演示与自动化测试。

**Non-Goals:**
- 不改变既有 5 个静态工作台的 `PipelineWorkspace` 拓扑执行器或 IndexedDB 缓存契约。
- 本阶段不实现 `backend/face/` 小型人脸库 1:N 身份识别与 SFace 特征持久化。
- 不实现单目标 CSRT/KCF 框选模式，也不在后端保存整段上传视频或生成导出视频文件。

## Decisions

### 决策 1：前后端职责拆分与本地执行后端

- **后端（`backend/tracking/` · 纯 CPU）**：
  - 负责加载与管理人脸检测模型与追踪器状态。由于 YuNet ONNX 模型仅约 230 KB、Haar 为内置轻量 XML，且 Kalman（状态向量 `[cx, cy, w, h, vx, vy, vw, vh]`）与匈牙利分配耗时在亚毫秒级，全部计算在本机 CPU 即可满足实时帧率需求，避免占满 GPU 显存及设备上下文切换开销；执行状态明确返回 `backend: "cpu"`。
  - **检测器对照**：
    1. `yunet`（默认）：`cv2.FaceDetectorYN.create(model_path, "", (w, h), score_threshold, nms_threshold, top_k)`，返回人脸包围盒、置信度与 5 个面部关键点（右眼、左眼、鼻尖、右嘴角、左嘴角）。权重为 `face_detection_yunet_2023mar.onnx`，置于 `backend/models/`（受 `CV_MODEL_DIR` 控制），启动与加载前均执行 SHA-256 校验，严禁请求链路联网下载。
    2. `haar`（对照）：`cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")`，零外置权重文件；当 YuNet 权重未准备时，接口与界面仍允许一键切换至 Haar 演示「传统 Viola-Jones 积分图+级联 vs 深度单阶段轻量化检测 YuNet」差异（Haar 不输出 5 关键点、侧脸与低光照召回较低，教学对比直观）。
  - **多目标追踪器（MOT）**：
    1. `bytetrack`（默认）：对每个激活/丢失缓冲轨迹维护 `cv2.KalmanFilter` 匀速运动模型；将当帧检测结果按 `scoreThreshold` 与 `lowScoreThreshold` 分为高分框与低分框：第一阶段高分框与所有活跃/丢失轨迹按 IoU 代价矩阵执行 `scipy.optimize.linear_sum_assignment`；第二阶段低分框与未匹配活跃轨迹继续做低阈关联，从而在短时遮挡、快速转头导致的置信度骤降帧中稳住 `Track ID`。
    2. `sort`（对照）：仅取 `score >= scoreThreshold` 的高分框执行单阶段 Kalman + IoU 匈牙利关联，用于对比单阶段与双阶段关联的抗 ID 跳变效果。

### 决策 2：单飞行 HTTP 帧流协议与会话状态管理

相比 WebSocket 复杂重连或把整个视频上传后端切片等待，采用**轻量会话制 REST + 单飞行（in-flight gating）请求流**：
- **API 端点设计**：
  - `GET /api/tracking/models`：返回当前 YuNet 权重就绪状态（`weightReady`、SHA-256、准备命令）与 Haar 可用状态、可用检测器/追踪器定义与默认超参数。
  - `GET /api/tracking/samples`：列出 `backend/samples/tracking/` 下的内置短视频样例 URL 与元信息（含静态资源路由，支持前端 `<video>` 直接播放）。
  - `POST /api/tracking/sessions`：创建一个新的追踪会话（返回 `sessionId`），用于隔离页面实例与视频播放进度上下文。
  - `POST /api/tracking/sessions/{sessionId}/frame`：`multipart/form-data` 提交压缩后的 JPEG 帧（如长边限制 640 px、质量 ~0.82）及当前实时参数 JSON（`detector`、`tracker`、`scoreThreshold`、`lowScoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval`）；后端按参数热更新/重建对应检测器与追踪器配置（若切换了追踪器类型或源改变则按策略更新，保留同一视频流内的连续性），可选跳帧模式下在非检测帧仅执行 Kalman `predict()` 外推位置（大幅提高感知帧率）。返回：
    - `frameIndex`、`imageSize`、`detector`、`tracker`、`backend`（`cpu`）与当前是否跳帧（`predictedOnly`）
    - `tracks`: 活跃及短时保留的轨迹数组（`trackId`, `box: [x,y,w,h]`, `score`, `landmarks?: [x,y][]`, `state: 'active' | 'lost'`, `age`, `hits`, `center: [x,y]`, `trail: [x,y][]`）
    - `detectionCount`、`activeTrackCount`、`totalIds`、`timingMs: { decodeMs, detectMs, trackMs, totalMs }`
  - `POST /api/tracking/sessions/{sessionId}/reset`：清空指定会话的轨迹历史与 Kalman 状态（用于视频 seek 拖动、点击重播、切换摄像头/视频源）。
  - `DELETE /api/tracking/sessions/{sessionId}`：显式释放服务端会话（页面卸载/组件销毁时调用 `keepalive` 或 `fetch` 清理）；服务端同时设置会话 TTL（例如 10 分钟无心跳自动过期清理）与并发会话上限防止内存增长。
- **前端防积压背压**：播放 loop 仅在上一帧请求完成后才从 `<video>` 当前画面截取下一帧发送；因此无论设备快慢（Mac CPU 约 10–30 ms/帧，或低配电脑更慢），网络请求永不排队堵塞，拖动或暂停立即响应。
- **摄像头暂停定格与恢复（`cameraPaused`）**：摄像头已开启期间，工具栏提供独立的「暂停画面 / 继续追踪」控制与「停止摄像头」分离：
  - 点击「暂停画面」时停止 RAF 抽帧循环、中止在途请求并调用 `video.pause()` 定格最后一帧画面，同时保留 `MediaStream` 活性、`latestResult`、Canvas 叠加框/关键点/轨迹与实时轨迹明细表（不调用 `/reset` 或清空画面）；在暂停定格态切换 `showLandmarks`、`showTrails`、`trailLength` 等叠加参数仍即时重绘最后一帧叠加层。
  - 点击「继续追踪」时恢复 `video.play()` 与抽帧循环继续推理，无需重新弹窗申请摄像头权限。
  - 无论当前处于运行态还是暂停定格态，点击「停止摄像头」、切换输入源模式或卸载组件，仍立即停止全部 `MediaStreamTrack` 并重置/销毁后端会话。

### 决策 3：双分组四架构 + 独立演示的五子路由全宽三栏布局

- 整页宽度与其余五大实验保持一致（复用 `.pipeline-workspace` 的 `max-width: 1800px; padding: var(--space-3) var(--space-4)`，窄屏 `<= 800px` 收窄内边距），并采用相同的三栏网格（左栏 `--library: 216px` ↔ `44px` + 中主区 `minmax(0, 1fr)` + 右侧参数栏 `--inspector: 286px`）。
- **左侧分组路由导航栏（`TrackingSidebar.vue`）**：对齐全站 [AlgorithmTree.vue](../../frontend/src/workspace/sidebar/AlgorithmTree.vue) 分组结构，支持桌面折叠与窄屏 `Drawer`，点击分别 `router.push` 至 5 个子路由（`/experiments/tracking` 默认重定向至 `/experiments/tracking/yunet`）：
  1. **人脸检测**分组：`YuNet`（`/experiments/tracking/yunet`）、`Viola-Jones Haar`（`/experiments/tracking/haar`）。
  2. **目标追踪**分组：`ByteTrack`（`/experiments/tracking/bytetrack`）、`SORT`（`/experiments/tracking/sort`）。
  3. **分割线 + 独立演示**：`实时演示`（`/experiments/tracking/demo`）。
- **4 个架构子路由（`/yunet`、`/haar`、`/bytetrack`、`/sort`）**：
  - 各自聚焦渲染自己的 3D 流程图（检测与追踪彻底拆开，不再连在同一张长图中），复用 `.algo-header`（算法标题、摘要与输入输出徽章）+ `PipelineGraph` + `StepDetailPanel`（含「原理」「代码」「可视化」），不渲染视频流舞台。
  - **右侧参数栏按架构裁剪**：架构页隐藏「人脸检测器 / 多目标追踪器」切换器（避免与左侧选中路由冲突），仅展示当前算法自身的可调参数：`YuNet` / `Haar` 展示 `scoreThreshold`；`ByteTrack` 展示 `scoreThreshold`、`lowScoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval`；`SORT` 展示 `scoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval`。
- **实时演示子路由（`/demo`，`TrackingDemoStage.vue`）**：
  - 独立呈现视频流/摄像头追踪与实时轨迹明细，不渲染网络架构图；主视频画布充分利用宽幅中栏放大显示（`max-width: calc(clamp(360px, 68dvh, 920px) * var(--ratio))`），顶部工具栏承接输入源切换、内置样例/上传选片、播放/摄像头控制与重置，离开 `demo` 路由时组件卸载自动停止相机轨道并 `DELETE` 会话。
  - 右侧参数栏在 `demo` 页保留完整的 `YuNet/Haar × ByteTrack/SORT` 组合切换器、全部超参数及叠加开关（`trailLength`、`showLandmarks`、`showTrails`）。

### 决策 3.1：四条聚焦流程图与参数联动「示例演算」可视化

保留 `TrackingPage` / `TrackingDemoStage` 的实时会话与调度逻辑；[trackingPipeline.ts](../../frontend/src/workspace/tracking/trackingPipeline.ts) 拆出 4 套聚焦的静态投影图（`detectorPipeline('yunet' | 'haar')` 与 `trackerPipeline('bytetrack' | 'sort', bypass)`），并由新增纯前端静态演算模块（`trackingExamples.ts` + `TrackingExampleViz.vue`）为每个节点提供真实可算的静态固定样例（在界面显著标明 `示例演算 · 非实时视频推理`）：

1. **YuNet 检测链路（`yunet`）**：固定一帧 `640×360` 多尺度候选示例（含 2 张清晰人脸 + 1 个遮挡低分候选 + 1 个重叠框）：
   - `采样与解码`：展示原图缩放比例与 `640×360` 输入尺寸（含紧凑人脸示意框）。
   - `ConvStem 与骨干` / `Tiny FPN`：展示 `P3 (80×45×64)`、`P4 (40×23×64)`、`P5 (20×12×64)` 步幅与特征尺寸对照表。
   - `多尺度预测头`：展示具体候选行的 `cls`、`obj`、`q = √(cls·obj)` 及 5 点偏移。
   - `解码与 NMS`：迷你 SVG 框图 + 候选表，**拖动右侧 `scoreThreshold` 实时变化每个候选的「保留 / 低于阈值 / NMS 抑制」状态与通过数**。
2. **Viola-Jones Haar 检测链路（`haar`）**：固定局部灰度块与滑窗级联样例：
   - `灰度与均衡化` / `积分图求和`：展示具体 `4×4` 像素块与积分图数值表，并代入公式 `S = I_br − I_tr − I_bl + I_tl` 给出算式结果。
   - `多尺度滑窗` / `级联早退`：展示窗口从 `12,480 → 1,820 → 310 → 18 → 4` 的逐级淘汰漏斗与耗时占比示意。
   - `合并与评分`：展示 4 个重叠窗口聚类与分数映射，**随 `scoreThreshold` 实时标记保留或滤除**。
3. **ByteTrack（`bytetrack`）与 SORT（`sort`）追踪对照链路**：二者共用**完全相同的连续帧经典样例（「双人脸运动 + `#2` 短时遮挡置信度骤降至 `0.32`」）**以便教学横向对照：
   - `Kalman 预测`：列出 `#1`、`#2` 的 8 维状态 `[cx, cy, w, h, vx, vy, vw, vh]` 与预测框。
   - `高分 IoU 关联`：按 `scoreThreshold` 过滤检测集并与预测框实时计算 `IoU` / 代价 `1 − IoU` 矩阵；结合 `iouThreshold` 高亮成功匹配格与未匹配项。
   - `低分补配`（仅 ByteTrack）：结合 `lowScoreThreshold` 与 `iouThreshold` 实时计算低分框 `D2 (0.32)` 能否挽救未匹配的 `#2`（将 `lowScoreThreshold` 调高过 `0.32` 时即时切换为挽救失败）；SORT 页则在相同输入下展示 `D2` 直接被单阶段舍弃、`#2` 被迫进入丢失缓冲的对照结论。
   - `轨迹管理`：根据当前 `maxAge` 与 `detectInterval > 1` 跳帧旁路（绕开检测直连 Kalman 预测），展示各 ID 保留/移除状态与保留帧数上限。

### 决策 3.2：节点讲解与参数同色联动

点击任一架构图算子或产物显示所属步骤的「原理」「代码」「可视化」；右侧栏只展示当前架构关联的参数组且与所属算子共享色标并保持双向高亮。

| 所属视图 / 步骤 | 右侧参数控件与说明 |
| --- | --- |
| `YuNet` / `Haar` 检测架构 | `scoreThreshold`（控制解码/合并阈值并实时重算示例保留状态与图例） |
| `ByteTrack` 追踪架构 | `scoreThreshold`、`lowScoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval`（实时重算 IoU 矩阵、低分挽救结果与旁路连线） |
| `SORT` 追踪架构 | `scoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval`（无 `lowScoreThreshold`，实时对比单阶段丢弃低分框差异） |
| `实时演示`（`/demo`） | 完整 `detector` / `tracker` 切换、`scoreThreshold`、`lowScoreThreshold`（仅 ByteTrack）、`iouThreshold`、`maxAge`、`detectInterval`、`trailLength`、`showLandmarks`（Haar 禁用）、`showTrails` |

### 决策 4：导航调整、6 卡网格与减少动效响应

- **路由与导航**：[router.ts](../../frontend/src/app/router.ts) 新增第 6 条 `experiment` 路由 `/experiments/tracking`（`name: 'tracking'`，标题「实时人脸追踪」），确保顶部导航、窄屏菜单、首页卡片与关于页自动同步展示（并更新 [workbench-navigation](../../openspec/specs/workbench-navigation/spec.md) 规格测试）。
- **首页 3×2 网格**：`HomePage.vue` 中 `.experiments` 在桌面宽屏由 `grid-template-columns: repeat(5, minmax(0, 1fr))` 调整为 `repeat(3, minmax(0, 1fr))`，让 6 张实验卡片形成齐整的 3×2 两行布局；`ExperimentCard.vue` 与 `VisionScene.vue` 补充 `mode === 'tracking'` 的卡片文案与矢量示意图（人脸检测框 + 5 关键点 + 动态轨迹曲线）。
- **减少动效（Reduced Motion）**：尊重导航「减少动效」开关与系统 `prefers-reduced-motion`；开启时关闭 `VisionScene` 动画、界面微过渡以及轨迹虚线流动特效（若启用），主功能实时追踪保持可用或按清晰离散渲染。

### 决策 5：离线权重与内置视频样例准备

- **YuNet ONNX 权重**：在 `backend/tracking/prepare_models.py` 中下载 OpenCV Zoo 官方 `face_detection_yunet_2023mar.onnx` 并以已知 SHA-256 校验，存入 `backend/models/`（可用 `--verify-only` 与 `--dir` 验证）；未下载时工作台仍可正常加载并使用内置 `Haar` 级联，同时在页面顶部给出准备命令行提示。
- **内置本地演示短视频**：在 `backend/samples/tracking/` 中准备至少 1 个本地轻量 MP4 短视频（含清晰可检测的真实人脸多帧连续运动与短时偏移，便于无摄像头机器、自动化测试与课堂离线一键演示；可由开源免版权人物素材生成或提供可复现脚本保证清晰度与合法许可）。

## Risks / Trade-offs

- **无物理摄像头或浏览器拒绝权限风险**：在桌面/云容器测试环境及无权限场景中，无法获取真实摄像头画面。
  - *缓解措施*：将「内置短视频」设为默认推荐开箱源，并在 `getUserMedia` 失败（如 `NotAllowedError`、`NotFoundError`、`OverconstrainedError` 或 HTTPS/上下文限制）时展示可读中文错误说明，引导切换上传视频或内置样例，不导致页面崩溃。
- **视频 `seek`/循环重播造成 ID 闪烁**：如果用户拖动进度条或循环播放时未清理后端 Kalman 速度历史，旧速度会导致新位置无法关联。
  - *缓解措施*：监听 `<video>` 的 `seeked`、`ended`、文件切换及「重置追踪」操作，同步调用 `/reset` 清空后端轨迹并清理前端轨迹缓存。
- **高分辨率视频或 4K 摄像头传输耗时**：直接发原图会显著拖慢单帧 JPEG 编码与 HTTP 传输。
  - *缓解措施*：前端采样 Canvas 自动等比缩放至长边不超过 640 px 后再按 JPEG 编码传输，绘制坐标通过归一化或比例映射回显示尺寸，兼具低延迟与高视觉锐度。
