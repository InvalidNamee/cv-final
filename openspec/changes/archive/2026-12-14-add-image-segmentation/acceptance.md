# 验收记录

日期：2026-12-13。环境：macOS Apple Silicon，后端 Python 3.13、torch 2.9.1、torchvision 0.24.1、opencv-contrib-python-headless 4.14.0.94；前端 Node.js 26、Vite 8、Playwright 1.66（Chromium）。

## 单元与构建

| 项目 | 结果 |
| --- | --- |
| `backend`：`pytest` | 167 passed（其中 `tests/segmentation` 39 项） |
| `frontend`：`vitest run` | 61 个文件、346 个用例通过 |
| `frontend`：`npm run build` | `vue-tsc --noEmit` 与 `vite build` 通过 |

后端分割测试覆盖：样例读取、无效图像与参数、窗口/核奇数约束、聚类数超过像素数、缺依赖与权重校验失败、CUDA/MPS/CPU 顺序与设备回退、普通错误直接返回；阈值三种模式的库调用一致性、Otsu 类间方差、局部阈值图与掩码逐像素一致、像素对照；分水岭标记副本与无种子提示；颜色聚类标签、中心与全图计数；DeepLabV3 的 ASPP 分支、21 类输出与原模型 argmax 掩码一致；LRASPP 的高低层、门控、融合与原模型掩码一致。

前端覆盖五种 DAG 与参数闭合、阈值模式控件显隐、单步共享请求、调参失效、迟到响应隔离、服务恢复、语义类别高亮与透明度不触发推理、全背景提示、同图对照不串图、深链接与静态路由。

## CPU 与 MPS 实跑

同一台机器上分别以 `PYTORCH_ENABLE_MPS_FALLBACK=1`（CPU）和默认设置（MPS）启动服务，预热后各发两次请求，取第二次 `timingMs.totalMs`。两次 MPS 响应均为 `backend=mps`、`deviceFallback=null`。

| 方法 | 样例与参数 | 设备 | `totalMs` | 结果 |
| --- | --- | --- | ---: | --- |
| `threshold` | `coffee.png`，fixed、阈值 110 | CPU | 25.8 | 前景 45.2% |
| `watershed` | `coffee.png`，默认参数 | CPU | 46.3 | 1 个前景种子，边界 2531 像素 |
| `color_kmeans` | `coffee.png`，K=5 | CPU | 43.9 | 5 个颜色簇 |
| `deeplabv3_resnet50` | `astronaut.png`，固定设置 | CPU | 407.3 | 人 43.9%，背景 56.1% |
| `lraspp_mobilenet_v3_large` | `astronaut.png`，固定设置 | CPU | 145.7 | 人 45.5%、摩托车 1.1%、背景 53.1% |
| `deeplabv3_resnet50` | 同上 | MPS | 275.8 | 与 CPU 相同的类别与占比 |
| `lraspp_mobilenet_v3_large` | 同上 | MPS | 82.4 | 与 CPU 相同的类别与占比 |

传统方法始终在 CPU 执行；深度权重由 `segmentation.prepare_models` 校验 SHA-256 后从 `CV_MODEL_DIR` 本地加载。语义掩码由模型 argmax 最近邻还原到原图尺寸，索引图与原模型输出逐像素一致。

## 浏览器验收（Playwright）

`1440×900` 与 `390×844` 下验证：

1. 默认进入 `/experiments/segmentation/threshold`；固定模式只显示固定阈值，切换 `adaptive` 后固定阈值隐藏、局部窗口与偏移出现；切换 `otsu` 后展示类间方差曲线。
2. 单步运行只产生 1 次 `POST /api/segmentation`，随后「运行全部」复用该结果；直方图、阈值标线/局部阈值图、像素对照、二值掩码与叠加均来自本次结果。
3. 分水岭展示二值化、开运算、距离、种子、背景、未知带、标记与边界；标记步骤可展开，边界叠加与区域图显示在原图尺寸。
4. 颜色 K-Means 展示 RGB 散点、簇标签、中心色板与区域图；把 K 从 5 调整为 3 后重新运行，表格与区域编号对应。
5. DeepLabV3 展示 Layer1–4、五条 ASPP 分支、拼接投影与类别得分；类别表含背景共 21 行，点击「人」高亮该类别，调整透明度或清除筛选不触发新请求；ASPP 阶段可折叠再展开。
6. LRASPP 展示高低层、全局池化门控（含 128 个通道数值条）、分类响应与融合；同图双模型对照显示两个模型的掩码边界、前景占比、设备和耗时。
7. 上传 `coffee.png` 与视频取帧后均可运行；桌面全局控件与分割对象同屏且不重叠；窄屏通过「算法」抽屉切换方法并更新地址。
8. 切换到图像分类再返回分割、刷新后恢复视频帧与 DeepLabV3 记录，刷新未新增分割请求。
9. 浏览器控制台与页面错误为 0；共 11 次分割请求（阈值单步/adaptive/otsu、分水岭、K-Means 两次、DeepLabV3、LRASPP、上传、视频帧、视频帧 DeepLabV3）。

截图与结果 JSON 位于 [output/playwright/dec13/segmentation/](../../../output/playwright/dec13/segmentation/)。

## 已知取舍

- 为支持阈值模式切换时的控件显隐，参数 schema 增加了 `visibleWhen`，由全局控件按引用的模式值过滤；其他实验未使用该字段，行为不变。
- 语义结果同时返回原图尺寸的无损索引图与预览尺寸的伪彩/单类 RGBA 掩码。索引图让掩码可无损还原，但大图像会增大记录体积；预览与分类占比仍按原图全像素统计。
- 传统分割固定 CPU；深度方法按 CUDA → MPS → CPU 选择，MPS 上 DeepLabV3 的掩码后处理（伪彩、单类掩码、边界与占比）占较大比例。
