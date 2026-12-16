# 验收记录

日期：2026-12-13。环境：macOS Apple Silicon，后端 Python 3.13、torch 2.9.1、torchvision 0.24.1、opencv-contrib-python-headless 4.14.0.94、ultralytics 8.3.200；前端 Node.js 26、Vite 8、Playwright 1.66（Chromium）。

## 单元与构建

| 项目 | 结果 |
| --- | --- |
| `backend`：`pytest` | 128 passed |
| `backend`：`uv lock --check` | 通过；依赖中只有 `opencv-contrib-python-headless`，无重复 `opencv-python` |
| `frontend`：`vitest run` | 56 个文件、327 个用例通过 |
| `frontend`：`npm run build` | `vue-tsc --noEmit` 与 `vite build` 通过 |

后端 `tests/detection` 覆盖参数校验、样例读取、缺失依赖与权重、CUDA/MPS/CPU 顺序与设备回退、普通错误直接返回、四种方法的真实产物与筛选参数；前端覆盖四种 DAG 与参数闭合、单步共享请求、调参失效、迟到响应隔离、服务恢复、候选区域不进入检测结果、同图对照不串图、深链接与静态路由。

## CPU 与 MPS 实跑

同一台机器上分别以 `PYTORCH_ENABLE_MPS_FALLBACK=1`（CPU）和默认设置（MPS）启动服务，预热后各发两次请求，取第二次 `timingMs.totalMs`。两次 MPS 响应均为 `backend=mps`、`deviceFallback=null`。

| 方法 | 样例与参数 | 设备 | `totalMs` | 结果 |
| --- | --- | --- | ---: | --- |
| `sliding_window_hog` | `astronaut.png`，默认参数 | CPU | 120.0 | 1 个行人框，分数 0.63 |
| `selective_search` | `astronaut.png`，fast、Top-100 | CPU | 1004.0 | 2443 个候选，展示 100 |
| `fasterrcnn_resnet50_fpn_v2` | `chelsea.png`，默认参数 | CPU | 2382.4 | 1 个猫框，分数 0.98 |
| `yolov8n` | `chelsea.png`，默认参数 | CPU | 78.5 | 1 个猫框，分数 0.88 |
| `sliding_window_hog` | 同上 | MPS | 121.7 | 与 CPU 相同的框与分数 |
| `selective_search` | 同上 | MPS | 1014.0 | 与 CPU 相同的候选数与 Top-N |
| `fasterrcnn_resnet50_fpn_v2` | 同上 | MPS | 43890.6 | 与 CPU 相同的框与分数；MPS 小算子开销高 |
| `yolov8n` | 同上 | MPS | 61.1 | 与 CPU 相同的框与分数 |

CPU 与 MPS 的中间产物已对照核验：滑窗的层级/窗口/9 方向分布/分数/抑制前后框，选择性搜索的初始分区与候选框，Faster R-CNN 的 Layer1–4、P2–P6、797 个提议、797×256×7×7 RoIAlign、分类与回归分支，YOLOv8n 的 C2f/SPPF、上下行融合与 P3/P4/P5 响应。深度权重均由 `detection.prepare_models` 校验 SHA-256 后从本地加载。

## 浏览器验收（Playwright）

`1440×900` 与 `390×844` 下验证：

1. 默认进入 `/experiments/detection/sliding_window_hog`，单步运行只产生 1 次 `POST /api/detection`，随后「运行全部」复用该结果，不再提交。
2. 滑窗结果展示检测框叠加图、中英类别、置信度与计数；NMS 节点同时展示抑制前后框；辅助统计堆叠在节点内。
3. 选择性搜索展示初始过分割、候选总数与展示数，候选框没有类别或置信度；切换 quality 后 k 值集合从 3 组变为 5 组。
4. Faster R-CNN 展示残差/FPN/提议/RoIAlign/分类与回归分支，提议框与最终框分开；YOLOv8n 展示 C2f、SPPF、上下行融合与三尺度表格；阶段可折叠再展开。
5. 上传 `coffee.png` 检测到杯子与餐桌；内置视频暂停后取帧并运行成功；同图双模型对照显示两模型的框、数量、参数、设备与耗时，换图后不再与旧结果配对。
6. 切换到图像分类再返回检测、刷新后恢复视频帧与记录，刷新未新增检测请求；窄屏通过「算法」抽屉切换方法并同步更新地址。
7. 浏览器控制台与页面错误为 0；共 6 次检测请求（单步滑窗、选择性搜索、Faster R-CNN、YOLOv8n、上传、视频帧）。

截图与结果 JSON 位于 [output/playwright/dec13/detection/](../../../output/playwright/dec13/detection/)。

## 已知取舍

- Ultralytics 声明依赖 `opencv-python`，项目用 uv 的 `dependency-metadata` 将其改指 `opencv-contrib-python-headless`，避免两个发行包覆盖同一 `cv2`。升级 Ultralytics 时需同步更新该元数据和 SHA-256。
- 滑窗 HOG 与选择性搜索在长边 1600/900 的工作尺度上执行后映射回原图，以控制密集窗口与候选合并的耗时；界面与响应均标注工作尺度。
