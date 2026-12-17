## 任务清单

### 1. 更新前端经典 CV 素材库与溯源清单
- [x] 1.1 准备并替换 `frontend/public/samples/` 图像资产：`canny-shapes.png`（Astronaut `512×512`）、`basic-detail.png`（Cameraman `512×512`）、`shapes-low-contrast.png`（Moon `512×512`）、`feature-texture.png`（Chapel 建筑立面 `640×480`）、新增 `classic-coins.png`（Coins 古币图）；确保全部 PNG/JPG 图经无损或高质量压缩且维度符合全站约束（`≤ 4096 px`、`< 10 MiB`）。
- [x] 1.2 从 Intel IoT DevKit `sample-videos`（CC-BY-4.0）离线裁剪并转码真实行人短视频替换 `frontend/public/samples/moving-shapes.mp4`（`640×360`、30fps、H.264 `yuv420p`、`+faststart`、去音轨，约 6s），同步截取首帧更新 `frontend/public/samples/moving-shapes-poster.png`。
- [x] 1.3 新增 `frontend/public/samples/manifest.json` 登记所有前端内置素材的 `id`、`filename`、`description`、`source`、`author` 与 `license`。
- [x] 1.4 更新 `frontend/src/samples/definitions/samples.ts`、`frontend/src/categories/basic.ts` 与 `frontend/src/algorithms/basic/index.ts`：刷新简化版中文名称与用途文案，加入 `classic-coins` 并绑定至基础图像处理及连通域类默认样例。
  - **验收标准**：静态资源无缺失；旧 `id` 与新 `classic-coins` 均可被 `SAMPLES` / `categorySamples()` 正确加载，页面无冗长开发注解文字。

### 2. 更新并验证后端双图特征匹配样例
- [x] 2.1 基于真实建筑立面（Chapel）与经典摄影图（Coffee / Cameraman）编写/执行生成脚本，按约 65% 重叠视角裁剪并施加小幅透视变换生成 `backend/samples/matching/{texture-a.jpg,texture-b.png,details-a.jpg,details-b.png}`。
- [x] 2.2 更新 `backend/samples/matching/manifest.json` 中各组双图 `title`、`description`、`source`、`author` 与 `license` 溯源记录。
  - **验收标准**：`GET /api/matching/samples` 返回 HTTP 200 且含有效来源信息；SIFT 与 ORB 均能在两组双图上通过 `POST /api/matching/match` 与 `POST /api/matching/stitch` 返回充足内点与合理全景融合图。

### 3. 替换为真实实拍人脸追踪视频并对接前端
- [x] 3.1 编写离线制备与检验脚本 `backend/tracking/prepare_samples.py`：从 Intel IoT DevKit `sample-videos`（CC-BY-4.0）拉取并离线转码两段真实实拍短片：`single_face_real.mp4`（单人实拍转头）与 `multi_face_real.mp4`（多人实拍互动，若多脸并发检出不足则自动切换同源多人行人片段），删除旧合成视频 `single_face_pan.mp4` 与 `dual_face_motion.mp4`。
- [x] 3.2 更新 `backend/samples/tracking/manifest.json`（包含 `filename`、`title`、`description`、`source`、`author`、`license`、`durationSec`）。
- [x] 3.3 更新 `frontend/src/pages/TrackingPage.vue` 样本下拉标签逻辑优先采用后端 `item.title`；更新 `backend/tests/tracking/{test_mot.py,test_api.py}` 与 `frontend/tests/workspace/TrackingWorkspace.test.ts` 中的样例文件名引用。
  - **验收标准**：在 CPU 基线下使用 `YuNet` 与 `Viola-Jones Haar` 抽帧检出率达标且 `multi_face_real.mp4` 存在稳定多目标 ID 追踪；无任何外网运行时请求；旧合成平移文件已移除。

### 4. 审计其余后端样例清单与资产完整性
- [x] 4.1 核查 `backend/samples/classification/manifest.json`、`backend/samples/detection/manifest.json` 与 `backend/samples/segmentation/manifest.json` 对应磁盘图片文件与许可证字段完整无缺失，确认保持当前真实经典图片集合不变。
  - **验收标准**：`classification`、`detection`、`segmentation` 全部现有后端测试通过且 manifest 图像文件 100% 就绪。

### 5. 为追踪 4 架构页 3D 流程图预填静态预览图（"死图"）
- [x] 5.1 基于新实拍人脸追踪视频与真实人脸坐标，编写静态缩略图生成脚本产出 `frontend/public/samples/tracking-previews/{yunet,haar,bytetrack,sort}/*.png` 共 29 张统一 `320×200` 清晰静态预览图（覆盖 `frame`、`image`、`c3`/`c4`/`c5`、`pyramid`、`cls`/`obj`/`bbox`/`kps`、`luma`、`sums`、`windows`、`accepted`、`detections`、`history`、`predicted`、`first`、`matches`、`retained`）。
- [x] 5.2 扩展 `frontend/src/renderers/image/ImageRenderer.vue` 与 `frontend/src/workspace/pipeline/PipelineGraph.vue`（`hasAvailableThumbnailImage`）支持 `{ kind: 'image-url', url: string }` 静态图像值，直接绑定 `<img :src="url">` 不创建冗余 Blob URL 且不触发 `fetch`。
- [x] 5.3 更新 `frontend/src/workspace/tracking/trackingPipeline.ts` 在 `addData` 中为所有数据节点注册 `defaultRenderer: 'image'`，新增 `frontend/src/workspace/tracking/trackingPreviews.ts` 并接入 `TrackingArchitecture.vue`（替换空 `refs`，注入含 `metadata: { width: 320, height: 200 }` 的 `DataRef`，在切换架构与卸载时释放 `DataStore` owner）。
  - **验收标准**：4 个架构页（`/experiments/tracking/{yunet,haar,bytetrack,sort}`）所有 3D 数据节点均显示对应静态预览图（不再为空白白板），折叠阶段卡片展示缩略马赛克，2D 回退图正常显示，顶部与节点仍清晰标注「示例演算」。

### 6. 全量测试、生产构建与浏览器端验收
- [x] 6.1 补齐并更新相关单元测试：
  - 前端：`frontend/tests/features/media-input/{samples.test.ts,MediaInput.test.ts}`、`frontend/tests/workspace/TrackingWorkspace.test.ts`（验证真实样例列表与 4 架构页面全部数据节点均绑定非空 `refs` 静态预览且卸载正常释放 `store`）。
  - 后端：`backend/tests/matching/`、`backend/tests/tracking/{test_mot.py,test_api.py}`。
- [x] 6.2 依次运行全套自动化检查并确保全绿：
  - `cd backend && uv run --no-sync pytest`
  - `cd frontend && npx vitest run --maxWorkers=4`
  - `cd frontend && npm run build`
- [x] 6.3 启动临时后端与 Vite 服务（与用户占用端口隔离）并用浏览器完成视觉验收（桌面 `1440×900` 与窄屏 `390×844`）：
  - 基础图像处理 / 特征提取弹窗展示经典标准图与 `classic-coins`、实景视频封面；
  - 双图特征匹配与拼接示例效果正常；
  - 实时追踪演示页可选择单人/多人实拍视频运行 YuNet/Haar + ByteTrack/SORT；
  - `/experiments/tracking/{yunet,haar,bytetrack,sort}` 全部 3D 节点（含 `上一帧轨迹`、`视频帧`、`人脸检测框`、`保留轨迹`）与阶段折叠马赛克无任何空白白板，三栏讲解与参数联动正常，控制台与 HTTP 请求零 `>=400` 报错。

### 7. 交付文档同步
- [x] 7.1 如需要更新 `README.md` 中的示例素材来源与 CC-BY-4.0 / Public Domain / CC0 署名说明，并确认所有任务均实测通过后再勾选本清单。
