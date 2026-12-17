## Context

本平台（Vue 3 + TypeScript + Vite 前端、Python + FastAPI 后端）已具备基础图像处理、特征提取与匹配、图像分类、目标检测、图像分割及实时人脸检测与多目标追踪工作台。当前存在三类影响教学直观性与验收观感的素材/预览短板：
1. 前端基础与特征样例（`frontend/public/samples/`）与后端双图匹配样例（`backend/samples/matching/`）仍采用几何色块合成图；
2. 后端追踪示例视频（`backend/samples/tracking/`）系将静态宇航员图片按几何曲线合成平移生成；
3. `/experiments/tracking/{yunet,haar,bytetrack,sort}` 4 个架构页的 3D `PipelineGraph` 未绑定预览数据引用，所有 3D 数据节点（包括用户截图标注的 `上一帧轨迹`）均为空白白板。

本次变更旨在一次性完成全站样例资产升级与追踪架构节点静态图填充，全过程遵循离线运行与授权合规边界。

## Goals / Non-Goals

### Goals
- 用授权明确、CV 教学中公认经典的公开领域 / CC0 / CC-BY-4.0 标准图像与真实视频替换全部几何合成样例。
- 在保留既有前端 5 个稳定样例 `id` 与匹配图片文件名的前提下更新图像内容，避免破坏用户本地素材记录与历史实验缓存；新增经典古币样例 `classic-coins` 丰富二值化/形态学/连通域实验。
- 追踪示例视频使用真实人物拍摄的短片并在转码后验证 YuNet 与 Haar 均能稳定检出人脸、ByteTrack 与 SORT 能产生真实轨迹 ID 变化。
- 为追踪 4 架构页的全部 29 个 3D 数据节点预置简洁清晰的静态示意预览图（"死图"），确保节点正面缩略图、2D 降级模式与阶段折叠马赛克均非白板，且清晰标注为「示例演算」。

### Non-Goals
- 不使用存在版权争议的标准图（如 Lenna）。
- 不修改已基于真实照片的 `backend/samples/{classification,detection,segmentation}/` 目录及对应模型推理代码。
- 不在追踪架构页 3D 节点上执行在线实时视频推理或引入额外网络请求。

## Decisions

### 1. 素材库全景审计与选材矩阵

| 所属模块 | 标识 / 文件名 | 当前状态 | 目标资产与选材理由 | 来源与许可证 | 尺寸 / 编码规范 | 重点服务实验 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 前端基础/特征 | `canny-shapes` (`/samples/canny-shapes.png`) | 几何色块合成图 | **经典人像 Astronaut**：经典彩色人像，纹理与边缘层次丰富 | NASA / `skimage.data.astronaut()`（Public Domain） | `512×512` PNG RGB | Canny 边缘、卷积、颜色空间、颜色量化 |
| 前端基础 | `basic-detail` (`/samples/basic-detail.png`) | 黑白方块条纹图 | **经典摄影师 Cameraman**：CV 教材经典灰度滤波与高频细节图 | `skimage.data.camera()`（Public Domain） | `512×512` PNG | 均值/高斯/中值滤波、锐化、尺度响应、积分图 |
| 前端基础 | `shapes-low-contrast` (`/samples/shapes-low-contrast.png`) | 灰底几何图 | **低对比度月面 Moon**：真实窄动态范围灰度图，直方图高度集中 | `skimage.data.moon()`（Public Domain） | `512×512` PNG | 灰度归一化、直方图均衡化 |
| 前端基础/特征 | `feature-texture` (`/samples/feature-texture.png`) | 棋盘圆环合成图 | **经典建筑纹理 Chapel**：历史礼拜堂立面，具非重复角点与多方向纹理，避免纯周期砖墙导致匹配歧义 | Library of Congress / U.S. Gov（Public Domain） | `640×480` PNG RGB | Harris、FAST、ORB、SIFT、Gabor、BoW |
| 前端基础（新增） | `classic-coins` (`/samples/classic-coins.png`) | 无 | **经典古币 Coins**：高对比孤立圆片分布，最契合二值阈值与连通区域教学 | `skimage.data.coins()`（Public Domain） | `~384×303` PNG | 阈值分割、形态学、连通区域标记 |
| 前端全站视频 | `moving-shapes` (`/samples/moving-shapes.mp4` + `-poster.png`) | 动画几何方块 | **实景视频（行人片段）**：截取真实行人步行画面及首帧封面 | Intel IoT DevKit `sample-videos`（CC-BY-4.0） | `640×360` 30fps H.264 `yuv420p` `+faststart` ~6s 无音轨 | 5 大分类通用视频暂停取帧 |
| 后端双图匹配 | `texture-a.jpg` / `texture-b.png`、`details-a.jpg` / `details-b.png` | 由旧合成图裁剪 | 分别由真实 **建筑纹理（Chapel）** 与 **咖啡杯/摄影师（Coffee/Cameraman）** 按约 65% 重叠区裁剪并施加小幅透视变换，保留原文件名兼顾测试兼容 | Public Domain / CC0-1.0（见 `matching/manifest.json`） | `~480–640 px` 离线图片 | 双图特征匹配与全景拼接 |
| 后端实时追踪 | `single_face_real.mp4`、`multi_face_real.mp4`（替代旧合成平移 clip） | NASA 静态图曲线平移合成 | **单人实拍转头**（`head-pose-face-detection-female.mp4`）与 **多人实拍互动**（`head-pose-face-detection-female-and-male.mp4`；若多脸稳定检出不足则回退同源 `face-demographics-walking.mp4`） | Intel IoT DevKit `sample-videos`（CC-BY-4.0） | `640×360` 25–30fps H.264 `yuv420p` `+faststart` 6–8s 无音轨 | 实时人脸检测（YuNet/Haar）与多目标追踪（ByteTrack/SORT） |
| 后端分类/检测/分割 | `classification/`、`detection/`、`segmentation/` | 已是 NASA / LOC / skimage 真实照片 | **审计通过，维持不变**：涵盖 `astronaut`、`chelsea`、`coffee`、`clock_motion`、`chapel`、`parachutes` | Public Domain / CC0-1.0 | 维持现状 | 分类、检测、分割工作台与单测 |

- **为何保留前端旧 `id` 与匹配旧文件名**：`frontend/src/core/sample/`、`userSamples` 与 `experimentCache` 在浏览器 `localStorage`/`IndexedDB` 中以 `{ source: 'asset', asset: 'canny-shapes' }` 等 `id` 持久引用内置样例；`matching` 单测亦直接读写 `texture-a.jpg` 等路径。保留标识名与路径、仅升级图像内容与元数据，可在零破坏迁移的前提下全面升级视觉质量；新增 `classic-coins` 则通过 `SAMPLES`、`CATEGORY_DEMO_IDS['basic-image-processing']` 与 `connected-components` 默认绑定无缝接入。
- **为何选择 Chapel（建筑立面）而非纯周期砖墙作为 `feature-texture`**：纯砖墙纹理周期性极强，容易在 ORB/SIFT 比率检验（Lowe's ratio test）中因相似描述符互相抑制而锐减内点数；建筑立面同时拥有屋檐、窗棂、木纹与不对称构件，既适合单图角点与方向滤波实验，又能在双图重叠拼接中产生充足而可靠的 RANSAC 内点。

### 2. 前后端分工、调用库与离线可复现性

- **前端媒体交付**：`frontend/public/samples/` 下的图片、短视频与 `manifest.json`，以及 `frontend/public/samples/tracking-previews/` 下的 29 张静态节点预览图均由前端静态资源目录直接提供，零外网依赖。
- **后端媒体制备与执行后端边界**：
  - 制备脚本 `backend/tracking/prepare_samples.py`（以及双图匹配/静态预览生成脚本）仅在开发准备阶段从权威公开源获取素材，并通过本地 `ffmpeg`（`libx264`、`-pix_fmt yuv420p`、`-movflags +faststart`、`-an` 去音轨）与 Python OpenCV（`cv2`）完成离线裁切、双图透视生成与逐帧检验；
  - 追踪检验脚本直接调用后端既有 `YuNet`（OpenCV `FaceDetectorYN` + SHA-256 校验权重）与 `Viola-Jones Haar`（OpenCV `CascadeClassifier`）在 **CPU 验收基线**上验证实拍视频检出效果；
  - 运行时（`uvicorn` 服务与前端浏览器）完全离线，严格执行不访问外网的约束；`backend/tracking/router.py` 的 `/api/tracking/samples` 从 `manifest.json` 校验白名单并提供 `FileResponse`，阻止路径遍历。
- **前端展示标题衔接**：`TrackingPage.vue` 中将从 `/api/tracking/samples` 返回对象读取 `item.title` 作为主标签，保留 `SAMPLE_TITLES` 仅作缺省兜底，从而解除文件名与 UI 文案的硬编码耦合。

### 3. 追踪 4 架构页 3D 节点静态死图（"死图"）技术方案

#### 3.1 渲染链路与零 Blob 泄漏静态 URL 支持
当前 `PipelineGraph.vue` 通过 `hasAvailableThumbnailImage(node, artifact)` 判断节点是否直接以缩略图贴入 3D WebGL 薄片（`nodeTextures`）和 2D 回退图（`PipelineDataView` -> `ImageRenderer`），并在阶段折叠时通过 `stagePreviewItems` 合成马赛克：
- 扩展 `ImageRenderer.vue` 与 `PipelineGraph.vue` 对 `RuntimeValue` 的判定，新增支持静态地址负载 `{ kind: 'image-url', url: string }`：
  - `hasAvailableThumbnailImage` 对 `kind === 'image-url'` 且非空 `url` 返回 `true`；
  - `ImageRenderer.vue` 识别到 `kind === 'image-url'` 时，直接将 `url` 写入 `<img>` 的 `src`，跳过 `store.preview`、`createObjectURL` 与额外 `fetch` 请求；
  - 在 `TrackingArchitecture.vue` 挂载或 `props.arch` / `props.projection` 变化时，调用新增模块 `frontend/src/workspace/tracking/trackingPreviews.ts` 中的 `populateTrackingPreviewStore(arch, projection, store)`：为当前投影中每个数据节点创建 `DataStore` owner（切换架构或 `onBeforeUnmount` 时 `store.release(owner)` 释放引用），按 `{ kind: 'image-url', url }` 写入 `refs` 并附带 `metadata: { width: 320, height: 200 }`（保证 `PipelineGraph` 计算 3D 薄片宽高比一致，不全部退化为正方形）。
- 同时更新 `trackingPipeline.ts` 的 `addData` helper，为每个数据节点配置 `renderers: [{ rendererId: 'image', source: 'actual', label: '示例静图' }]` 与 `defaultRenderer: 'image'`，使 3D 贴图、`StageBox` 折叠马赛克以及下方详情预览均统一命中静态死图。

#### 3.2 四架构 29 个节点静态图画面规划
由离线脚本基于新实拍追踪视频截取典型帧，并用 OpenCV/Pillow 绘制统一尺寸（`320×200` PNG）的 crisp 静态教学缩略图，存放于 `frontend/public/samples/tracking-previews/<arch>/<nodeId>.png`：

- **`yunet`（11 个节点）**：
  - `frame`（视频帧）：实拍人脸视频原始采样帧，带微弱帧序号角标；
  - `image`（BGR 图像）：归一化送检帧（640×360 等比缩放与通道提示）；
  - `c3` / `c4` / `c5`：分别展示 `/8`、`/16`、`/32` 分辨率尺度网格与对应激活热力叠加；
  - `pyramid`（P3/P4/P5）：三尺度金字塔并排特征响应拼图；
  - `cls` / `obj` / `bbox` / `kps`：分别以热力响应图（分类前景、目标度）与框偏移网格、五点局部峰值叠加图直观区分解耦头 4 路张量；
  - `detections`（人脸框与五点）：NMS 过滤后实拍帧上的人脸框、置信度标签与 5 点关键点落点。
- **`haar`（7 个节点）**：
  - `frame`、`image`：同输入实拍帧；
  - `luma`（均衡灰度图）：灰度化 + `equalizeHist` 高对比度人脸帧；
  - `sums`（矩形区域和）：积分图伪彩梯度与典型黑白 Haar 矩形模板示意叠加；
  - `windows`（候选窗口）：多尺度密集绿色/青色候选滑窗框覆盖画面；
  - `accepted`（通过的窗口）：级联 25 阶早退后仅剩少数重叠聚合候选簇；
  - `detections`（人脸框与分数）：`groupRectangles` 合并后的最终人脸框与权重评分。
- **`bytetrack`（6 个节点）** 与 **`sort`（5 个节点）**：
  - `detections`（人脸检测框）：实拍多脸帧中标注高分框（绿色 `#1` 0.94）与半遮挡低分框（琥珀 `#2` 0.32）+ 新进目标（0.78）；
  - `history`（上一帧轨迹）：暗化上一帧背景 + `#1` 与 `#2` 的历史框及轨迹拖尾线（彻底解决用户截图中 `上一帧轨迹` 空白问题）；
  - `predicted`（预测框）：在历史位置（虚线框）指向 Kalman 状态外推预测框（蓝色箭头与实线框）；
  - `first`（仅 ByteTrack，`首轮结果与低分框`）：高分框已配对 `#1`（绿色连线）与保留待二次挽救的低分候选框（琥珀高亮）；
  - `matches`（`两轮关联结果` / `关联结果`）：ByteTrack 版显示低分框二阶段挽救 `#2` 成功；SORT 版清晰对照展示低分框被丢弃、`#2` 未配对转缓冲；
  - `retained`（保留轨迹）：活跃 ID、缓冲倒计时与延续轨迹折线的最终输出态。

#### 3.3 算法思想、参数映射、主次堆叠与样式一致性
- 预填死图仅充当 3D 流程图与阶段缩略马赛克的可视载体；顶部标签保持「示例演算 · 参数联动」，`trackingLabels` 状态保持 `视频输入 / 输入检测框 / 历史状态 / 示例演算`。
- 选中任意算子或数据节点后，下方 `StepDetailPanel` 依旧完整展示「原理」（所有可调参数 `scoreThreshold`、`lowScoreThreshold`、`iouThreshold`、`maxAge`、`detectInterval` 与同色高亮映射不变）、「代码」与「可视化」（`TrackingExampleViz` 实时随右侧滑块重新演算候选保留、IoU 矩阵、低分挽救 vs SORT 丢弃以及 `detectInterval > 1` 跳帧旁路）。
- 全页严格沿用 `workbench.css` 变量、圆角与配色，不新增无样式原生控件或多余开发者注释文案；前端展示标题、用途说明保持简洁直白。

## Risks / Trade-offs

- **实拍多人视频的检出连续性波动**：相比人工平移静态图，真实多脸转头视频在极度侧脸或 Haar 级联下可能偶发漏检。
  - *缓解策略*：在 `prepare_samples.py` 内置自动化验证阈值（例如 YuNet 与 Haar 在单人及多人视频抽检帧上均应具有稳定高检出率，且 `multi_face_real.mp4` 具备多目标并发帧），优先验证 `head-pose-face-detection-female-and-male.mp4`；若该视频仅少量帧同时正脸，则直接切换同仓库的 `face-demographics-walking.mp4`（CC-BY-4.0）或精选多脸并发片段并在脚本中锁定。
- **前端测试或用户样本历史引用旧样例名**：已有单测或旧用户存储可能断言 `canny-shapes`、`basic-detail`、`feature-texture` 存在。
  - *缓解策略*：保留全部 5 个原有 `id` 和 PNG/MP4 路径，仅更新图片/视频内容、名称用途与新增 `classic-coins`，确保 `MediaInput.test.ts`、`samples.test.ts`、`experimentCache.test.ts` 与既有浏览器缓存平滑过渡；新增 `classic-coins` 相关断言作为增量补充。
- **29 张静态预览图增加仓库体积**：`320×200` 量化压缩 PNG 每张约 15–45 KiB，合计不足 1.2 MiB，与前端常规 PNG 资源量级一致，对构建和加载影响极微；可通过 `pngquant`/Pillow `optimize=True` 控制体积。
