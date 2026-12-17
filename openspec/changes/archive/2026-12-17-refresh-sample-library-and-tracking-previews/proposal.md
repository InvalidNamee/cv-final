## Why

1. **基础图像处理与双图匹配内置素材缺乏真实视觉语义**：当前前端内置图片（`frontend/public/samples/`）与后端双图匹配样例（`backend/samples/matching/`）主要由程序合成的纯色几何图形构成，难以直观呈现真实摄影图在边缘检测、直方图均衡化、空域滤波、角点提取与跨视角全景拼接中的效果差异，也缺乏计算机视觉经典标准测试图的教学代表性。
2. **人脸追踪示例视频系静态图曲线合成平移**：当前 `backend/samples/tracking/` 下的 `single_face_pan.mp4` 与 `dual_face_motion.mp4` 均基于静态 NASA 宇航员图像按固定轨迹平移拼接而成，缺少真实人物头部姿态偏转、尺度与光照变化、多人交互以及短时遮挡，无法真实检验 YuNet、Haar 级联与 ByteTrack / SORT 的检测与关联差异。
3. **追踪工作台 4 个架构页的 3D 流程图节点呈现空白**：由于 `TrackingArchitecture.vue` 向 `PipelineGraph` 传入空的 `store` 与 `refs`，`/experiments/tracking/{yunet,haar,bytetrack,sort}` 中「视频帧」「上一帧轨迹」「人脸检测框」「保留轨迹」等所有数据节点均显示为空白白色薄片，收起阶段时也缺少缩略马赛克预览，降低了架构拓扑的直观可读性。

## What Changes

### 包含的功能
1. **前端经典 CV 素材库更新与兼容保留**（`frontend/public/samples/` + `samples.ts` + 新增 `manifest.json`）：
   - 在保留既有 5 个稳定样例 `id`（保障本地用户素材记录与实验缓存向后兼容）的基础上，将全部合成几何图形与几何动画替换为版权清晰（Public Domain / CC0 / CC-BY-4.0）的经典 CV 测试图与真实实景短片，并新增 1 张经典古币样例 `classic-coins`：
     - `canny-shapes` (`/samples/canny-shapes.png`) → **经典人像（Astronaut）**（NASA Public Domain，`512×512` RGB，兼顾边缘、卷积、颜色空间与色彩量化）；
     - `basic-detail` (`/samples/basic-detail.png`) → **经典摄影师（Cameraman）**（Public Domain，`512×512`，滤波、细节增强、尺度响应与积分图）；
     - `shapes-low-contrast` (`/samples/shapes-low-contrast.png`) → **低对比度月面（Moon）**（Public Domain，`512×512`，低动态范围直方图均衡化与灰度归一化）；
     - `feature-texture` (`/samples/feature-texture.png`) → **经典建筑纹理（Chapel）**（Public Domain U.S. Gov / LOC，历史建筑立面 `640×480` PNG，兼具非重复角点与多方向纹理，服务 Harris/FAST/ORB/SIFT/Gabor/BoW）；
     - `classic-coins` (`/samples/classic-coins.png`，新增) → **经典古币（Coins）**（Public Domain，`skimage.data.coins()`，服务阈值分割、形态学与连通区域标记，并绑定至基础图像处理及连通区域类默认样例）；
     - `moving-shapes` (`/samples/moving-shapes.mp4` + `/samples/moving-shapes-poster.png`) → **实景视频（行人片段）**（源自 Intel IoT DevKit `sample-videos` CC-BY-4.0，`640×360` H.264 `yuv420p` `+faststart`，约 6s 无音轨 + 真实首帧封面，覆盖全站 5 个分类的视频暂停取帧演示）。
   - 在 `frontend/public/samples/manifest.json` 记录每份前端素材的文件名、来源、作者与许可证，供离线核验。
2. **后端双图匹配样例同步更新**（`backend/samples/matching/`）：
   - 保留 `texture-a.jpg`、`texture-b.png`、`details-a.jpg`、`details-b.png` 文件名以兼容既有测试与接口契约，改由真实经典图（历史建筑立面 + 经典摄影师/咖啡杯）按约 65% 重叠区域裁剪并施加小幅透视变换生成；同步更新 `backend/samples/matching/manifest.json` 的来源说明与许可证。
3. **后端人脸追踪样例替换为真实实拍视频**（`backend/samples/tracking/`）：
   - 删除静态图合成平移的 `single_face_pan.mp4` 与 `dual_face_motion.mp4`，替换为源自 `intel-iot-devkit/sample-videos`（CC-BY-4.0）离线转码的 2 段真实人脸短片：`single_face_real.mp4`（单人实拍转头）与 `multi_face_real.mp4`（多人实拍互动；若多脸持续检出不足则回退同仓库行人实拍视频）；
   - 新增可复现离线制样与 YuNet/Haar 检出验收脚本 `backend/tracking/prepare_samples.py`，在 `backend/samples/tracking/manifest.json` 中补充 `title`、`author`、`source`、`license` 字段；更新 `TrackingPage.vue` 优先读取后端返回的 `title`。
4. **其余后端样例审计确认**：
   - 核验 `backend/samples/classification/`、`backend/samples/detection/` 与 `backend/samples/segmentation/` 当前真实公开领域/CC0 摄影图与 `manifest.json` 完整性，确认无需替换，保持已有图像分类、目标检测与图像分割基准稳定。
5. **追踪 4 架构页 3D 流程图节点预填静态预览图（"死图"）**：
   - 为 `yunet`、`haar`、`bytetrack`、`sort` 全部数据节点（覆盖 `视频帧`、`BGR 图像`、`C3/C4/C5`、`P3/P4/P5`、`cls/obj/bbox/kps`、`人脸框与五点`、`均衡灰度图`、`矩形区域和`、`候选窗口`、`通过的窗口`、`人脸框与分数`、`人脸检测框`、`上一帧轨迹`、`预测框`、`首轮结果与低分框`、`关联结果`/`两轮关联结果`、`保留轨迹`，共 29 个节点）预生成 `320×200` 静态 PNG 预览图；
   - 扩展 `ImageRenderer.vue` 与 `PipelineGraph.vue` 支持 `{ kind: 'image-url', url: string }` 静态图像值，在 `trackingPipeline.ts` 挂接节点渲染器并新增 `trackingPreviews.ts` 接入 `TrackingArchitecture.vue`，使 3D 节点贴图、2D 回退图与阶段折叠马赛克均展示明确直观的静态示意预览图，不再显示空白白板。

### 不包含的功能（项目边界）
- 不引入任何版权存疑或授权不明的图像（如 Lenna）；所有素材必须具备可追溯的 Public Domain / CC0 / CC-BY-4.0 来源并在 `manifest.json` 登记。
- 不改动 `backend/samples/{classification,detection,segmentation}/` 的现有图片文件与相关算法推理逻辑。
- 不在追踪架构页（`/experiments/tracking/{yunet,haar,bytetrack,sort}`）启动实时神经网络/视频流推理，节点预填图仅为面向教学理解的静态「示例演算」示意死图。
- 不在前端或后端运行时发起外网下载，所有更新后的图片、视频与节点静态图均随仓库离线打包交付。

## Capabilities

### Modified Capabilities
- `media-input`: 更新全站内置基础图像处理与特征提取图像及短视频 demo 的素材内容、经典样例 `classic-coins` 与目录 `manifest.json` 溯源要求。
- `feature-matching-stitching`: 更新双图特征匹配与拼接内置样例源图为真实经典影像，并在后端清单注明来源与许可证。

### Added Capabilities
- `realtime-face-tracking`: 增补真实实拍人脸追踪内置视频样例清单与追踪工作台 4 个架构页 3D 流程图节点静态预览图（死图）规范（当前主规格库 `openspec/specs/` 下尚无 `realtime-face-tracking` 规格文件，故以新增增量形式补齐）。

## Impact

- **前端资源与配置**：`frontend/public/samples/*`、`frontend/public/samples/manifest.json`（新增）、`frontend/public/samples/tracking-previews/{yunet,haar,bytetrack,sort}/*.png`（新增 29 张）、`frontend/src/samples/definitions/samples.ts`、`frontend/src/categories/basic.ts`、`frontend/src/algorithms/basic/index.ts`。
- **前端渲染与追踪工作台**：`frontend/src/renderers/image/ImageRenderer.vue`、`frontend/src/workspace/pipeline/PipelineGraph.vue`、`frontend/src/workspace/tracking/trackingPipeline.ts`、`frontend/src/workspace/tracking/trackingPreviews.ts`（新增）、`frontend/src/workspace/tracking/TrackingArchitecture.vue`、`frontend/src/pages/TrackingPage.vue`。
- **后端样例与脚本**：`backend/samples/matching/{texture-a.jpg,texture-b.png,details-a.jpg,details-b.png,manifest.json}`、`backend/samples/tracking/{single_face_real.mp4,multi_face_real.mp4,manifest.json}`（移除旧 `single_face_pan.mp4`、`dual_face_motion.mp4`）、`backend/tracking/prepare_samples.py`（新增）及双图生成脚本。
- **测试与文档**：`frontend/tests/features/media-input/*`、`frontend/tests/workspace/TrackingWorkspace.test.ts`、`backend/tests/matching/*`、`backend/tests/tracking/{test_mot.py,test_api.py}` 与 `README.md` 素材署名说明。
