# 计算机视觉实验平台

本机运行的计算机视觉实验平台。基础图像处理覆盖颜色、滤波、增强和边缘，特征提取与匹配提供单图特征、双图匹配和图像拼接，图像分类提供九种传统和深度方法及相应可解释结果，目标检测提供滑窗 HOG+SVM、选择性搜索、Faster R-CNN 与 YOLOv8n，图像分割提供阈值、分水岭、颜色 K-Means、DeepLabV3 与 LRASPP。各工作台支持选择本地图像或从视频截取静态帧。

[首页](http://127.0.0.1:5173/) 用同一幅窗边猫插画演示五类视觉任务。悬停或用 Tab 聚焦实验卡片即可预览，点击或按 Enter 进入实验。主图和卡片均为示意，不提交推理任务。导航中的「减少动效」或系统减少动态效果设置可关闭动画。

[关于页](http://127.0.0.1:5173/about) 提供操作指引和执行位置说明，可从[现有实验](http://127.0.0.1:5173/about#experiments)查找每个方法的用途与关键调用。

## 后端

需要 Python 3.12 或更高版本，以及 uv（开发验证使用 Python 3.13 和 uv 0.11）。

首次安装依赖时需要联网：

```sh
cd backend
uv sync --locked
```

在 `backend/` 下启动服务（依赖已安装时可以断网运行）：

```sh
uv run --no-sync uvicorn main:app --host 127.0.0.1 --port 8000
```

在另一个终端检查 `GET /api/health`。正常时返回 HTTP 200 和 `{"status":"ok"}`：

```sh
curl -i http://127.0.0.1:8000/api/health
```

图像处理请求、响应和联调示例见 [后端接口说明](backend/API.md)，方法、参数和对应代码见 [算法说明](backend/ALGORITHMS.md)。

在 `backend/` 下运行后端单测：

```sh
uv run --no-sync pytest
```

### 本地图像分类

在 `backend/` 下选择一种安装方式。普通 `uv sync --locked` 提供健康检查、双图匹配拼接和传统分类。后端使用含 `HOGDescriptor` 的 OpenCV 4.x。

| 环境 | 安装命令 |
| --- | --- |
| Apple Silicon Mac，或只需 CPU 的受支持平台 | `uv sync --locked --extra classification` |
| Windows/Linux x86-64，配有支持 CUDA 12.8 的 NVIDIA 驱动 | `uv sync --locked --extra classification-cuda` |

两套分类依赖互斥，均使用 PyTorch 2.9.1 和 torchvision 0.24.1。Mac 使用官方的 macOS 构建。启动服务时保持 `PYTORCH_ENABLE_MPS_FALLBACK` 未设置或设为 `0`，让服务统一处理设备切换。[PyTorch 安装版本与构建](https://pytorch.org/get-started/previous-versions/) · [CUDA 12.8 驱动说明](https://docs.nvidia.com/cuda/archive/12.8.0/cuda-toolkit-release-notes/index.html)

在 `backend/` 下载并校验官方权重。`--models default` 准备 ResNet-18、MobileNetV3-Large、ViT-B/16，`all` 再加入 AlexNet、VGG-16 和 GoogLeNet。可传一个或多个模型名按需准备。

```sh
uv run --no-sync python -m classification.prepare_models --models all
uv run --no-sync python -m classification.prepare_models --models all --verify-only
```

默认权重目录是 `backend/models/`，可设 `CV_MODEL_DIR` 或用脚本的 `--dir` 指定准备目录。若使用 `--dir`，运行服务时将 `CV_MODEL_DIR` 指向相同目录。旧的 `CV_CLASSIFIER_WEIGHTS` 仍可覆盖 ResNet-18 的单文件路径。服务首次分类时只从本地校验并加载权重，权重文件变化后会在下一次请求重新校验。

传统分类在 `backend/` 单独准备。工具下载 Imagenette-320 并校验官方 MD5，使用训练集拟合并在验证集评估，资产与 SHA-256 清单写入 `backend/models/traditional/`（可用 `CV_MODEL_DIR` 修改根目录）。已有相同拆分的本地素材可通过 `--dataset-dir <目录>` 直接使用，目录应包含 `train/<WNID>/` 和 `val/<WNID>/`。首轮验证可用 `--max-per-class 250` 限制训练样本，验证仍使用完整验证集。

```sh
uv run --no-sync python -m classification.prepare_traditional
```

| 本地样例（位于 `backend/samples/classification/`） | 参考类别 | 来源与许可 |
| --- | --- | --- |
| `chelsea.png` | 虎斑猫 | [Stefan van der Walt，CC0](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.chelsea) |
| `coffee.png` | 咖啡杯 | [Rachel Michetti，CC0](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.coffee) |
| `clock_motion.png` | 挂钟，运动模糊 | [scikit-image 示例，公有领域](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.clock) |
| `chapel.jpg` | 教堂（Imagenette） | [Thomas T. Waterman / 美国历史建筑调查，公有领域](https://www.loc.gov/resource/hhh.sc0340.photos/?sp=1) |
| `parachutes.jpg` | 降落伞（Imagenette） | [NASA / James Blair，公有领域](https://www.nasa.gov/image-article/orion-under-three-main-parachutes/) |

用上面的 uvicorn 命令启动服务。先检查 `GET /api/classify/models` 是否列出九种方法及 `weightReady`。对已准备的深度模型各发两次请求，先用默认 Top-5，再改为 Top-3，并选一个视频帧 PNG 重试一次。核对实际 `backend`、双语预测、5 个空间阶段、全局特征及 224×224 Grad-CAM 热力图和叠加图。首次与第二次耗时对比可使用响应中的 `timingMs.totalMs`。请求示例及字段见 [分类接口文档](backend/API.md#本地图像分类接口)。

- MPS 验收在 Apple Silicon 上进行。启动时保持 `PYTORCH_ENABLE_MPS_FALLBACK` 未设置或为 `0`，核对推理响应为 `backend=mps`。
- CPU 验收可使用无可用加速设备的环境。若在同一台有 MPS 的 Mac 上对照测试，可在 `backend/` 使用以下受控启动命令屏蔽两项硬件探测。

```sh
uv run --no-sync python -c 'import torch, uvicorn; torch.cuda.is_available = lambda: False; torch.backends.mps.is_available = lambda: False; uvicorn.run("main:app", host="127.0.0.1", port=8000)'
```

- CUDA 验收需安装 `classification-cuda` 并在 NVIDIA 主机上运行，核对推理结果为 `backend=cuda`。

### 实机验收耗时（CPU / Apple Silicon MPS / NVIDIA CUDA · 重构后管线）

下表记录全量重构对齐后（含深度微结构 `detailNodes` 前向 Hook 采集、差异化 DAG 拆分与主输出堆叠渲染），本机（Apple Silicon macOS）与远程 CUDA 主机（`NVIDIA GeForce RTX 5060 Ti 16311 MiB`、`classification-cuda` / `torch 2.9.1+cu128`）对内置样例（分类用 `parachutes.jpg`，匹配拼接用 `texture-a.jpg` / `texture-b.png`）实测的 `timingMs.totalMs`（单位 ms，预热后单次请求，深度网络含「首选 / 切换候选类重算 Grad-CAM」）：

| 算法 | 执行后端 | CPU `totalMs` (ms) | MPS `totalMs` (ms) | CUDA `totalMs` (ms) | 首选预测 / 特征结果 |
| --- | --- | --- | --- | --- | --- |
| `sift`（单图 4 步） | `CPU` | 23.1 | — | — | 200 关键点，200 × 128 梯度描述子 |
| `feature-match`（SIFT） | `CPU` | 59.4 | — | — | 438 对 RANSAC 内点（堆叠矩阵） |
| `feature-stitch`（SIFT + feather） | `CPU` | 67.3 | — | — | 438 对内点，全景拼接 |
| `bow_svm` | `CPU` | 675.9 | — | — | 高尔夫球（Imagenette-10） |
| `hog_svm` | `CPU` | 256.8 | — | — | 降落伞（Imagenette-10） |
| `lbp_color_tree` | `CPU` | 13.8 | — | — | 降落伞（Imagenette-10） |
| `alexnet` | `CPU` / `MPS` / `CUDA` | 29.7 / 29.5 | 128.2 / 69.5 | 86.4 / 86.0（旧 5 项版） | 三体船（`detailNodes: 8`） |
| `vgg16` | `CPU` / `MPS` / `CUDA` | 296.9 / 121.4 | 123.5 / 108.6 | 94.2 / 86.0（旧 4 项版） | 降落伞（`detailNodes: 18`） |
| `googlenet` | `CPU` / `MPS` / `CUDA` | 125.3 / 115.5 | 375.7 / 364.5 | 138.0 / 171.8（旧 9 项版） | 降落伞（`detailNodes: 79`） |
| `resnet18` | `CPU` / `MPS` / `CUDA` | 63.9 / 62.2 | 130.5 / 122.2 | 87.9 / 98.6（旧 5 项版） | 降落伞（`detailNodes: 29`） |
| `mobilenet_v3_large` | `CPU` / `MPS` / `CUDA` | 169.6 / 163.9 | 375.2 / 718.5 | 138.2 / 125.6（旧 6 项版） | 降落伞（`detailNodes: 69`） |
| `vit_b_16` | `CPU` / `MPS` / `CUDA` | 156.4 / 163.8 | 277.9 / 308.2 | 95.2 / 79.9（旧 5 项版） | 降落伞（`detailNodes: 61`） |

> 注：端到端浏览器实机在 `1440×900` 与 `390×844` 下验证 `/experiments/classic` 返回 404、`sift` 单图 4 步（高斯/DoG 尺度空间、Rich Keypoints 与 128 维描述子矩阵）与 `feature-match`/`feature-stitch`（Stage 1 折叠与占位卡直接展开、`inliers` 主节点内部堆叠 3×3 矩阵表）、分类页全 9 项（6 深度模型均对标 `googlenet` 粒度展开完整多 Stage 可折叠拓扑、全部 `detailNodes`、`8/18/79/29/69/61` 全层捕获、移除切换开关默认常开、Python 语法高亮自包含代码与右侧参数说明，AlexNet 保留单路并注记 2012 双卡分组演化，ViT 使用专属 `encoder.ln[:, 0]` CLS 提取，3 传统方法自包含代码与唯一 `predictions` 主输出内部堆叠 Grad-CAM/决策依据）、零裸 CSS 与 0 控制台/页面错误；全架构 `detailNodes` 改版仅在本地 CPU 与 Apple Silicon MPS 复测（`CUDA` 列保留此前 5–9 项版基线读数）。详录见 [验收记录](openspec/changes/complete-matching-and-classification/acceptance.md)。


### 本地目标检测

目标检测在 `backend/detection/` 单独实现，传统方法使用 OpenCV contrib，深度方法复用 PyTorch/torchvision，并可选加载 Ultralytics YOLOv8n。在 `backend/` 选择安装方式：

| 环境 | 安装命令 |
| --- | --- |
| CPU 或 Apple Silicon（含传统方法与两个深度模型） | `uv sync --locked --extra detection` |
| 已装分类依赖并补充 YOLO | `uv sync --locked --extra classification --extra detection` |
| Windows/Linux x86-64，配有 CUDA 12.8 的 NVIDIA 驱动 | `uv sync --locked --extra detection-cuda` |

基础依赖已从 `opencv-python-headless` 切换为 `opencv-contrib-python-headless`，提供 `ximgproc.segmentation`。Ultralytics 固定为 8.3.200；它原本声明依赖 `opencv-python`，本项目在 `pyproject.toml` 的 `[tool.uv] dependency-metadata` 中把这一项改为 `opencv-contrib-python-headless`，避免两个包同时提供 `cv2`。首次安装后可用以下命令确认依赖和旧实验：

```sh
uv pip list | grep -i opencv   # 只应出现 opencv-contrib-python-headless
uv run --no-sync python -c "import cv2, cv2.ximgproc; print(cv2.__version__, hasattr(cv2.ximgproc, 'segmentation'))"
uv run --no-sync python -c "from ultralytics import YOLO; print('ultralytics ok')"
uv run --no-sync pytest
```

Ultralytics 首次导入会写设置文件，服务端已把 `YOLO_CONFIG_DIR` 设为 `backend/.cache/ultralytics`。两个深度权重都从本地文件校验后加载，请求链路不下载权重：

```sh
uv run --no-sync python -m detection.prepare_models --models all
uv run --no-sync python -m detection.prepare_models --models all --verify-only
```

默认权重目录为 `backend/models/`，可用 `CV_MODEL_DIR` 或脚本的 `--dir` 指定。Faster R-CNN 使用 torchvision 官方 `fasterrcnn_resnet50_fpn_v2_coco-dd69338a.pth`，YOLOv8n 使用 `yolov8n.pt`，二者都核对 SHA-256。

| 本地样例（位于 `backend/samples/detection/`） | 包含目标 | 来源与许可 |
| --- | --- | --- |
| `astronaut.png` | 人 | [NASA / scikit-image，公有领域](https://github.com/scikit-image/scikit-image/blob/v0.25.2/skimage/data/astronaut.png) |
| `chelsea.png` | 猫 | [Stefan van der Walt，CC0](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.chelsea) |
| `coffee.png` | 杯子 | [Rachel Michetti，CC0](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.coffee) |

启动服务后先查看 `GET /api/detection/models` 中的 `availableDevices`、`yoloAvailable`、`selectiveSearchAvailable` 和每个方法的 `weightReady`，再按方法发请求：

```sh
curl -fsS http://127.0.0.1:8000/api/detection \
  -F 'image=@samples/detection/astronaut.png' \
  -F 'algorithm=sliding_window_hog' \
  -F 'params={"scale":1.05,"winStride":16,"scoreThreshold":0.5,"nmsThreshold":0.3}'

curl -fsS http://127.0.0.1:8000/api/detection \
  -F 'image=@samples/detection/astronaut.png' \
  -F 'algorithm=selective_search' \
  -F 'params={"strategy":"fast","maxCandidates":100}'

curl -fsS http://127.0.0.1:8000/api/detection \
  -F 'image=@samples/detection/chelsea.png' \
  -F 'algorithm=fasterrcnn_resnet50_fpn_v2' \
  -F 'params={"scoreThreshold":0.5,"nmsThreshold":0.5,"maxDetections":20}'

curl -fsS http://127.0.0.1:8000/api/detection \
  -F 'image=@samples/detection/chelsea.png' \
  -F 'algorithm=yolov8n' \
  -F 'params={"scoreThreshold":0.25,"nmsThreshold":0.5,"maxDetections":20}'
```

响应字段和错误码见 [目标检测接口](backend/API.md#本地目标检测接口)。本机 CPU 与 MPS 预热后单次请求的总耗时：

| 方法 | 样例与参数 | CPU `totalMs` | MPS `totalMs` | 结果 |
| --- | --- | ---: | ---: | --- |
| `sliding_window_hog` | `astronaut.png`，默认参数 | 120.0 | 121.7 | 1 个行人框，判别分数 0.63 |
| `selective_search` | `astronaut.png`，fast、Top-100 | 1004.0 | 1014.0 | 2443 候选，展示 100 |
| `fasterrcnn_resnet50_fpn_v2` | `chelsea.png`，默认参数 | 2382.4 | 43890.6 | 1 个猫框，分数 0.98 |
| `yolov8n` | `chelsea.png`，默认参数 | 78.5 | 61.1 | 1 个猫框，分数 0.88 |

两次实跑均返回 `backend=mps`、`deviceFallback=null`，没有发生回退。Apple Silicon 上 Faster R-CNN 在 MPS 上会执行大量小算子，单次推理明显慢于 CPU；服务仍按规定优先级选择 MPS，只有设备不可用或算子不支持时才回退。需要 CPU 验收时沿用上面的受控启动命令，或设置 `PYTORCH_ENABLE_MPS_FALLBACK=1`。

2026-12-13 用 Playwright 在 1440×900 与 390×844 验证了默认滑窗单步与全部运行（同一次请求）、选择性搜索候选区域、Faster R-CNN 双分支、YOLOv8n 三尺度、上传图片、视频取帧、同图对照、阶段折叠、切换分类后返回并刷新恢复且不新增检测请求。截图与结果记录见 [检测验收](output/playwright/dec13/detection/)。


### 本地图像分割

图像分割在 `backend/segmentation/` 单独实现。阈值、分水岭和颜色 K-Means 只使用基础 OpenCV，不需要额外依赖；DeepLabV3 与 LRASPP 复用已有的 PyTorch/torchvision 可选环境（`classification` 或 `detection` 额外依赖）。未安装 Torch 时服务仍启动，传统方法可用，深度方法在模型清单中显示依赖不可用。

```sh
uv run --no-sync python -c "import cv2; print(cv2.__version__)"
uv run --no-sync python -c "import sys; sys.modules['torch'] = None; from segmentation import traditional; print('传统分割可用')"
```

深度权重同样提前准备并校验，请求链路不联网：

```sh
uv run --no-sync python -m segmentation.prepare_models --models all
uv run --no-sync python -m segmentation.prepare_models --models all --verify-only
```

默认权重目录为 `backend/models/`，可用 `CV_MODEL_DIR` 或 `--dir` 指定。DeepLabV3 使用 `deeplabv3_resnet50_coco-cd0a2569.pth`，LRASPP 使用 `lraspp_mobilenet_v3_large-d234d4ea.pth`，均核对 SHA-256。

| 本地样例（位于 `backend/samples/segmentation/`） | 包含目标 | 来源与许可 |
| --- | --- | --- |
| `astronaut.png` | 人 | [NASA / scikit-image，公有领域](https://github.com/scikit-image/scikit-image/blob/v0.25.2/skimage/data/astronaut.png) |
| `chelsea.png` | 猫 | [Stefan van der Walt，CC0](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.chelsea) |
| `coffee.png` | 杯子 | [Rachel Michetti，CC0](https://scikit-image.org/docs/0.25.x/api/skimage.data.html#skimage.data.coffee) |

启动服务后可先查看 `GET /api/segmentation/models` 的依赖、设备和权重状态，再发请求：

```sh
curl -fsS http://127.0.0.1:8000/api/segmentation \
  -F 'image=@samples/segmentation/coffee.png' \
  -F 'algorithm=threshold' \
  -F 'params={"mode":"otsu","threshold":127,"blockSize":31,"offsetC":5}'

curl -fsS http://127.0.0.1:8000/api/segmentation \
  -F 'image=@samples/segmentation/coffee.png' \
  -F 'algorithm=watershed' \
  -F 'params={"kernelSize":3,"dilateIterations":2,"seedRatio":0.4}'

curl -fsS http://127.0.0.1:8000/api/segmentation \
  -F 'image=@samples/segmentation/coffee.png' \
  -F 'algorithm=color_kmeans' \
  -F 'params={"clusters":5}'

curl -fsS http://127.0.0.1:8000/api/segmentation \
  -F 'image=@samples/segmentation/astronaut.png' \
  -F 'algorithm=deeplabv3_resnet50' \
  -F 'params={}'

curl -fsS http://127.0.0.1:8000/api/segmentation \
  -F 'image=@samples/segmentation/astronaut.png' \
  -F 'algorithm=lraspp_mobilenet_v3_large' \
  -F 'params={}'
```

响应字段和错误码见 [图像分割接口](backend/API.md#本地图像分割接口)。本机 CPU 与 MPS 预热后单次请求的总耗时：

| 方法 | 样例与参数 | CPU `totalMs` | MPS `totalMs` | 结果 |
| --- | --- | ---: | ---: | --- |
| `threshold` | `coffee.png`，fixed、阈值 110 | 25.8 | —（传统方法固定 CPU） | 前景 45.2% |
| `watershed` | `coffee.png`，默认参数 | 46.3 | — | 1 个前景种子，边界 2531 像素 |
| `color_kmeans` | `coffee.png`，K=5 | 43.9 | — | 5 个颜色簇 |
| `deeplabv3_resnet50` | `astronaut.png`，固定设置 | 407.3 | 275.8 | 人 43.9%，背景 56.1% |
| `lraspp_mobilenet_v3_large` | `astronaut.png`，固定设置 | 145.7 | 82.4 | 人 45.5%、摩托车 1.1%、背景 53.1% |

两次 MPS 实跑均返回 `backend=mps`、`deviceFallback=null`，没有发生回退。传统方法始终在 CPU 上执行。

2026-12-13 用 Playwright 在 1440×900 与 390×844 验证了阈值三种模式切换与控件显隐、分水岭标记步骤、颜色聚类 K 值、DeepLabV3/LRASPP 分支与类别高亮、透明度不触发推理、同图对照、上传、视频取帧、折叠、窄屏导航以及切换分类后刷新恢复且不新增运行。截图与结果记录见 [分割验收](output/playwright/dec13/segmentation/)。

## 前端

推荐使用 Node.js 24 LTS（本机验证使用 Node.js 26 和 npm 11）。首次安装依赖时，在另一个终端从项目根目录运行：

```sh
cd frontend
npm ci
```

在 `frontend/` 下启动服务：

```sh
npm run dev
```

打开 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)。若启动提示端口占用，先关闭占用 `5173`（前端）或 `8000`（后端）的服务，再重试。

首页可进入[基础图像处理](http://127.0.0.1:5173/experiments/basic)、[特征提取与匹配](http://127.0.0.1:5173/experiments/features)、[图像分类](http://127.0.0.1:5173/experiments/classification)、[图像分割](http://127.0.0.1:5173/experiments/segmentation)与[目标检测](http://127.0.0.1:5173/experiments/detection)，导航栏可查看后端连接状态。

关于页提供章节目录、实验方法说明和 GitHub 仓库入口。导航中的「减少动效」开关会记住当前浏览器的偏好；窄屏从「设置」打开。若系统已要求减少动效，站内不能强制开启动效。

### 前端目录与测试

- `frontend/src/app/pipelineRegistry.ts` 集中注册算法、算子、执行环境、素材约束与展示组件。
- `frontend/src/algorithms/basic/index.ts` 与 `frontend/src/algorithms/features/index.ts` 提供基础与特征实验入口，`frontend/src/algorithms/classification/index.ts` 汇总图像分类实验，`frontend/src/algorithms/detection/index.ts` 汇总目标检测实验，`frontend/src/algorithms/segmentation/index.ts` 汇总图像分割实验。`frontend/src/operations/backend/detection.ts` 与 `frontend/src/operations/backend/segmentation.ts` 定义两类实验的端口、参数、讲解与结果映射，`frontend/src/renderers/detection/` 与 `frontend/src/renderers/segmentation/` 展示产物和同图对照。`frontend/src/algorithms/basic/canny.ts` 声明 Canny 的具名数据端口、连线、参数绑定与教学步骤。`frontend/src/operations/opencv/definitions.ts` 定义算子、参数和步骤讲解。
- `frontend/src/core/schema/` 定义素材、流程、展示与执行的数据契约。`frontend/src/core/pipeline/` 负责定义校验、拓扑编排、参数快照与教学视图投影。
- `frontend/src/core/execution/` 按拓扑顺序调用注册的执行实现。浏览器 CPU 实现位于 `frontend/src/executors/opencv/`，通过 OpenCV.js WASM 完成计算。
- `frontend/src/core/data/store.ts` 在当前会话按素材和运行分别管理资源。下游读取原始值，渲染器按需生成并缓存预览。替换素材、运行失效或退出工作区时释放对应资源，使用中的资源在操作完成后释放。
- `frontend/src/workspace/` 根据定义组装控件、结果、讲解和代码公式，其中 `frontend/src/workspace/pipeline/` 通过 `elkjs`（`elkLayout.ts` 正交布局、主干中心端口与折叠重连）、`tensorSizing.ts`（张量尺度/通道映射及右侧面投影宽度补偿）与单场景 `three`（`threeScene.ts` 3D 层板、压合切片及可选视角控制）在 `PipelineGraph.vue` 中渲染架构图。图像、热力图和折叠模块预览贴在右侧可见大面；默认/复位视角下主要输出路径水平向右，图片竖边沿屏幕纵向、横边向右上倾斜，连线只沿屏幕横向或纵向，紧凑算子符号位于连线上。多输入在符号处汇入、多输出从符号分出；符号前不画箭头尖，只有指向数据产物的末端画箭头尖。无 WebGL 时使用同步 SVG 图和可操作的 DOM 节点。`frontend/src/features/media-input/` 负责素材选择、视频播放和取帧。
- `frontend/tests/` 按被测模块存放单测。

### 接入新流程

1. 参照 Canny 定义素材角色、输入输出、数据节点、操作实例和具名端口连线。教学步骤按讲解顺序排列，执行顺序由连线决定。
2. 在 `pipelineRegistry.ts` 注册算法定义。已有算子可以直接引用，同一算子的实例可分别配置和调参。新增算子时注册端口和参数定义，并为目标执行环境提供具名端口的实现。
3. 通过 `PipelineWorkspace.vue` 传入注册表、算法 ID 和执行环境 ID。根据需要在数据节点和教学步骤中引用已注册的渲染器与讲解器。
4. 在 `frontend/tests/` 添加流程测试。可参考 `tests/workspace/PipelineWorkspace.test.ts` 中只追加定义、复用两个高斯实例的例子。

在 `frontend/` 下运行 `npm run test` 和 `npm run build`。

单图工作台使用 `npm ci` 安装的 OpenCV.js，Vite 从本机前端服务按需提供含 WASM 的脚本。公式使用 KaTeX（MIT），代码块使用 `highlight.js` 本地按需注册 JavaScript 语言包离线高亮。[OpenCV.js 4.12.0-release.1](https://www.npmjs.com/package/@techstark/opencv-js/v/4.12.0-release.1)

## 单图工作台操作

1. 打开基础图像处理或特征提取与匹配页中的单图实验，工作区在尚无分类历史记录时会自动加载当前分类的首个兼容图像样例（不写入用户素材库且不自动执行）。左侧悬挂式算法栏将二级分组的展开/收起箭头置于行右端，两侧边栏均在内缘原位提供带轻量动效的显式侧边栏图标折叠开关；顶部工具条保留操作按钮与右侧单处执行环境标识，当前素材名统一在画布下方状态行与流程图首层体现。工具条的「选择素材」与「缓存管理」弹窗均支持点击弹窗外空白遮罩区域直接关闭；素材弹窗支持内置样例、已保存素材、本地 JPEG、PNG 和 H.264 MP4。视频在弹窗中播放和暂停，点击「选取当前画面」确认静态帧。图片及选定帧由浏览器处理，单张图像上限为 10 MiB，宽高各不超过 4096 像素。
2. 中央标题下方展示算法简介与独立着色的输入/输出徽章，执行环境（如 `浏览器 CPU`）仅保留在顶部工具条右侧。中央流程图默认以斜视正交相机展示沿屏幕水平方向延伸的主要路径；图像和热力图贴在薄板右侧可见大面，旁路按正交线绕开无关节点，算子符号压在线段中间，名称与状态置于下方。点击「3D 视角调整」可旋转视图，点击「复位视角」恢复水平主干；节点仍可用 Tab/Enter 选择。
3. 「运行全部」按依赖执行流程。「单步运行」从选中的操作或图像生产节点开始，每次处理一个操作，无显式选择时从第一个可运行的待处理节点开始。若缺少前序输入，按界面提示先运行对应操作。切换同分类实验时保留兼容素材。
4. 点击任一层板或操作节点，下方紧邻展开本步讲解、KaTeX 公式、离线语法高亮代码（JavaScript）、真实输入输出及统一样式化的数据表与防拉伸计算证据。右侧悬挂控件栏仅展示紧凑的分组参数控件（小标题与数值输入框同行、下方紧贴滑块，6 项以内离散选项直接外显为单选按钮组）；工作区不再渲染最下方独立对照面板，首尾输入/输出层板可直接点击查看详情，状态行显示当前素材与生效参数。窄屏通过工具条的「算法」「全局控件」打开抽屉。
5. 画布中有真实图像预览的产物优先显示缩略图；卷积核使用 conv 网格图标，直方图使用 hist 柱状图，关键点、向量和未知产物各有类型图标。图标表示数据类型；待运行、运行中、已就绪、已失效、有效空结果和失败由独立状态文字区分。预览失败会明确提示，可以重新运行或选择素材。
6. 「显示方式」使用单选 toggle 按钮，单视图不显示切换器。核默认显示带符号与真实系数的权重热力图，高斯核保留权重和与归一化说明。描述子、词典、仿射变换和特征向量使用最多 16×32 的数值窗口，通过起始行/列查看其余数据；单元格可查看完整值。关键点、词分配和连通统计使用具名数据表。图像坐标、灰度选择在相关视图间保持，切换视图不执行算法。

五个实验均可用静态图像或选定的视频帧，使用浏览器 CPU 上的 OpenCV.js WASM。兼容的当前状态可恢复卷积核、灰度分布、查找表和角点等原始数值产物。[经典教学算子](frontend/src/operations/opencv/teaching.ts) · [执行实现](frontend/src/executors/opencv/operations.ts)

| 实验 | 样例与参数 | 步骤、输出和库调用 |
| --- | --- | --- |
| 高斯平滑 | 示例图像。核大小 3、5、7，默认 5 | 浮点单位脉冲经 `cv.GaussianBlur` 生成实际权重，灰度图经 `cv.filter2D` 与 8 位转换得到平滑图。在「卷积乘加」对照邻域、核、逐格乘积与实际输出。试选 (0, 0) 查看反射取样 |
| 直方图均衡化 | 低对比度图像。映射由输入分布确定 | `cv.calcHist` 统计频数，`cv.integral` 计算累计计数，再缩放并量化为 `cv.LUT` 使用的整数表。点击频数柱，查看该灰度的累计比例、浮点映射和双列连线。「均衡前后灰度分布」对照两张图和同尺度直方图 |
| 预设核卷积 | 示例图像。均值核或锐化核，默认均值核 | `cv.filter2D` 生成带符号响应，`convertTo` 生成 8 位输出。切核前后查看同一位置，比较各项乘积和饱和处理 |
| FAST 角点检测 | 示例图像。阈值 1–100，默认 20 | `cv.FastFeatureDetector` 给出抑制前后坐标，`cv.circle` 标记保留点。在「抑制前候选」查看 16 点圆环，在「保留角点」对照筛选结果 |
| Canny 边缘检测 | 示例图像或视频帧。低、高阈值默认 50、150，要求 `0 ≤ 低阈值 < 高阈值 ≤ 255` | 选择步骤输出的「局部计算证据」，沿同一坐标查看 RGB、平滑权重、`cv.Sobel` 响应、`cv.cartToPolar` 的方向、`cv.Canny1` 的细化结果、`cv.threshold` 的强弱分类和 `cv.connectedComponents` 的八连通区域 |

Canny 修改阈值后可继续复用预处理、梯度和细化产物，只重新计算双阈值分类和滞后连接。缓存按实际输入、参数、算子和执行环境匹配。视频恢复的是已选取的静态帧及其时间。浏览器空间不足时会提示本地保存未完成。

## 素材、恢复与缓存

「选择素材」弹窗上方为当前分类绑定的 demo 预览卡，标有「示例」、图片/视频类型和用途。基础分类提供示例图像、视频、低对比度、细节与纹理样例；特征单图实验提供纹理、共享图像和视频，匹配和拼接从后端读取成对样例，分类从后端读取图像样例。视频预览使用本地封面，仍需播放/暂停并确认一帧。

下方「我的素材」是同一浏览器、同一站点的全局用户素材库。导入图片和选定视频帧按最近成功使用排序，每页 12 项，同时间按稳定 ID 排序。图片按内容去重；视频帧保留来源和取帧时间，来自不同视频的相同画面分别保留。只保存已确认的静态帧，不保存完整用户视频。预览按当前页加载，翻页和关闭弹窗会释放预览 URL；读取损坏的单项会显示不可用，其他项仍可选择。不兼容素材不参与选择，也不改变最近顺序。

分类各自记住最近选择，特征页分别记住单图和双图素材。刷新、重进页面或重新选择素材时，只读取同一分类/素材/算法版本/执行环境的最新兼容状态，恢复参数和有效节点，不触发计算；缺少产物或依赖的分支待重算，可继续单步。历史列表、回放、历史对比与节点固定对比已移除。每次运行覆盖该作用域的当前状态，不保存无界的操作事件。

工具条「缓存管理」列出各实验的当前状态/缓存条目及可统计的计算产物字节数。可选择一个或多个实验清理，或取消选择。清理包含所选算法的所有版本、素材和执行环境。用户素材、缩略图、最近顺序、分类选择、应用设置和当前编辑参数保留；其他实验引用的共享产物继续保留。已打开的同站点页面会取消被清理实验的任务，迟到结果不能回填。清理后点击运行会重新计算。存储失败会保留选择并提示重试；素材或当前状态保存失败时，本页结果仍可查看，刷新后可能丢失。

首次升级会分批原子迁移旧分类素材与最近状态，保留来源和帧时间；同图合并后改写分类指针。缺少旧时间时使用持久记录的迁移时间，并以 ID 稳定排序。失败批次保留旧记录，下次读取可重试；无法确认归属或不可读的旧记录保守保留。升级后旧代码不能读取新素材库和当前状态；回退前应使用浏览器配置备份，或在独立站点/配置中运行旧版。键规则、夹具及中断验证见 [迁移说明](openspec/changes/redesign-experiment-workbench/media-migration.md)。

标题与品牌使用系统衬线字体，正文与控件使用系统无衬线字体，仅代码区域与行内代码使用系统 monospace 字体栈并保留中文回退，不请求网络字体；KaTeX 保留自带数学字体。完成依赖安装后，断开外网并保留本机前后端服务，重新打开单图实验页，使用本地 demo 执行；算法和 WASM 均从本机资源加载，不调用后端算法接口。执行标签应为「浏览器 CPU」，双图和分类结果由本地服务计算。

## 基础图像处理工作台


打开 [基础图像处理](http://127.0.0.1:5173/experiments/basic)。左侧按四个小类组织实验，所有小类默认展开；选择素材、运行、恢复和缓存管理见单图工作台操作。所有实验都在浏览器 CPU 上使用 OpenCV.js WASM。

| 小类 | 实验与方法 |
| --- | --- |
| 表示与归一化 | 颜色空间转换（`cv.cvtColor`/`cv.split`）、灰度归一化（`cv.minMaxLoc` + `convertTo`）、几何归一化（`cv.getRotationMatrix2D` + `cv.warpAffine`） |
| 平滑与增强 | 高斯平滑、中值滤波（`cv.medianBlur`）、对比度调整（`cv.convertScaleAbs`）、直方图均衡化、Gabor 增强（公式生成核 + `cv.filter2D`） |
| 滤波与边缘 | 预设核卷积、边缘与导数响应（Roberts/Prewitt/Sobel/Laplacian/Kirsch/LoG）、Canny |
| 尺度与统计 | LoG 与 DoG、积分图（`cv.integral`）、连通域分析（`cv.threshold` + `cv.connectedComponentsWithStats` + `cv.applyColorMap`） |

高斯平滑、直方图均衡化、预设核卷积和 Canny 在基础页直接运行。分类分别记住最近选择，单图工作台共用用户素材。内置样例新增「纹理样例」和「细节样例」，分别适合纹理/特征和滤波/统计实验。Gabor 核因 OpenCV.js 未提供 `getGaborKernel` 而按公式生成，后续滤波仍调用 OpenCV 的 `filter2D`。

## 如何读流程图

每个独立阶段有可检查的输入、方法与产物，初次进入时默认展开。短流程（如中值滤波、ORB）平铺展示。共享输入、统计表、矩阵和简单连接随步骤展示。添加算法时按真实端口划分阶段，每个操作只归属一处，跨阶段复用的数据要同时列入上游输出和下游输入。可参考[分组构建器](frontend/src/algorithms/shared/stages.ts)与[逐算法检查清单](frontend/tests/algorithms/stageInventory.test.ts)。

重复结构优先展开能体现差异的实例，其余保留为可单独展开的摘要。点击摘要中的步骤可定位到对应算子，控件色标与算子一致。折叠只改变视图，单步仍遍历内部操作并显示进度，调参、运行和恢复都保留当前会话的开合选择。

例如，直方图均衡化同时展开统计映射与查表核验。先查看频数、累计、缩放和量化表，再沿灰度图和查找表两路查看均衡结果及前后直方图。对比度调整的前后分布分别来自灰度图和调整图，调整图仍是唯一主结果。

## 特征提取与匹配工作台

打开 [特征提取与匹配](http://127.0.0.1:5173/experiments/features)。SIFT、双图匹配与拼接由本地后端执行，其余单图实验在浏览器 CPU 运行。

| 小类 | 实验与方法 |
| --- | --- |
| 角点与局部特征 | Harris 的响应和选点共享灰度输入，FAST 可检查圆周候选与抑制结果，SIFT 展示尺度空间与 128 维描述子，ORB 联合检测与描述 |
| 纹理与梯度 | Gabor 滤波器组默认展开 0°，45°、90°、135° 各自收起。四路共享灰度输入，各自制核和滤波，全部响应共同计算能量。单方向增强实验支持调节角度 |
| 汇聚与聚类 | K-Means 聚类（`cv.kmeans` + 中心颜色量化）、视觉词袋（ORB 描述子 + `cv.kmeans` 词典 + `BFMatcher` 逐描述子词分配与词频）、特征融合（灰度与梯度方向直方图分别 L1 归一化后拼接） |

本期未接入 denseSIFT、SURF、Haar-like 和 Fisher Vector。传统学习与降维（SVM、决策树、AdaBoost、Latent SVM、PCA/Eigenfaces、LDA/Fisherfaces、ICA）只有[占位说明](http://127.0.0.1:5173/experiments/traditional)，不提供运行控件，不作为首页可用实验或关于页可用方法展示。


特征融合的灰度与方向分支同时展开，可分别查看两个归一化向量。匹配与拼接可使用内置重叠双图，也可分别打开 JPEG、PNG 或从 MP4 选取静态帧。匹配分为双图特征与比率筛选、RANSAC 几何估计两段。查看内外点和单应矩阵 H，映射方向为图 B → 图 A。

拼接把匹配三步归为第一段，第二段完成透视投影和融合。画布覆盖图 A 边界和图 B 投影后的四角，若出现负坐标则平移两图。最后一步的 `blendMode` 控制重叠区权重，`average` 等权混合，`feather` 按到边界的距离加权。单步和全量复用同一对素材与参数的结果。

## 图像分类工作台

选择已就绪的模型和样例、本地图像或视频静态帧。传统模型分为特征提取与分类决策两段，查看 SIFT 词频、HOG 方向与范数或 LBP 和 HSV 拼接，再检查 10 类决策分数或决策树路径。深度模型默认采集特征与 Grad-CAM，点击双语预测中的候选类别可切换归因目标。结果标出实际设备和耗时。

| 模型 | 首次展开的阶段 |
| --- | --- |
| AlexNet | 浅层和深层 |
| VGG-16 | 卷积组 1、5 |
| GoogLeNet | Stem、Inception 3a、5b，各保留四支 |
| ResNet-18 | Stem、Layer 2.0 投影捷径、Layer 4.1 恒等捷径 |
| MobileNetV3-Large | Bneck 5、15 |
| ViT-B/16 | Encoder 1、12 |

ViT 的图块投影加入 CLS 和位置编码后生成 197 个标记。每块第一次残差相加的结果同时进入 LN2 和第二条捷径，只有前馈路径使用 LN2 输出。热力图仅绘制 196 个图块，末端分类读取归一化后的 CLS。若提示缺少归一化前的序列，请确认后端已更新后重新运行。


## 目标检测工作台

打开[目标检测](http://127.0.0.1:5173/experiments/detection)，默认进入滑窗 HOG+SVM。左侧按「传统检测方法」和「深度检测模型」分组；可选内置样例、本地 JPEG/PNG 或从 MP4 选取静态帧，单张图像上限 10 MiB、宽高各不超过 4096 像素。切换方法会同步更新 `/experiments/detection/<algorithmId>`，刷新或前进后退保持选中项。

| 方法 | 可调参数 | 中间产物 |
| --- | --- | --- |
| 滑窗 HOG + SVM | 金字塔缩放步长 `scale`、窗口步幅 `winStride`、SVM 分数阈值 `scoreThreshold`、IoU 抑制阈值 `nmsThreshold` | 尺度层级与窗口数、密集窗口、代表窗口的 9 方向能量与元胞/块网格、判别分数分布、抑制前后框 |
| 选择性搜索 | 预设 `strategy`（fast/quality）、Top-N `maxCandidates` | 初始过分割标签图、层次合并预设与候选总数、按库顺序截取的前 N 个候选框（无类别与置信度） |
| Faster R-CNN | 分数阈值 `scoreThreshold`、IoU 抑制阈值 `nmsThreshold`、最大检测数 `maxDetections` | 归一化统计、Layer1–4 残差阶段、P2–P6 FPN、区域提议、RoIAlign、分类与框回归双分支、分类别抑制 |
| YOLOv8n | 分数阈值 `scoreThreshold`（conf）、IoU 抑制阈值 `nmsThreshold`、最大检测数 `maxDetections`（max_det） | 补边输入、Conv/C2f/SPPF 骨干、自顶向下与自底向上融合、P3/P4/P5 响应、NMS 前后框 |

「运行全部」按依赖执行，「单步运行」从选中节点开始；同一素材与参数的检测结果在后续节点间共享，不会每步重新推理。点击任一层板查看「原理」「代码」「可视化」，辅助统计、特征图和对照都堆叠在对应主节点下。结果为空时保留原图并显示零计数提示；缺少依赖、权重或服务不可用时给出原因，修正后可重试。

页面下方的「同图双模型对照」比较同一素材上最近一次 Faster R-CNN 与 YOLOv8n 的框、数量、参数、实际设备、模型前向推理耗时和后端请求总耗时。推理计时包含前向钩子采集，排除权重加载和预览绘制。只对同一素材配对，缺少另一结果时提示先运行，不会把不同图片的结果拼在一起。

## 图像分割工作台

阈值分割先确定阈值来源，再复用灰度图逐像素比较并生成掩码。颜色 K-Means 先聚类，再按色板重建区域。分水岭分三段，先二值化并开运算，接着并行求前景种子和背景范围并生成标记，最后将原图与标记共同送入分水岭。两种语义模型各保留三段，类别选择和透明度只影响显示。

打开[图像分割](http://127.0.0.1:5173/experiments/segmentation)，默认进入阈值分割。左侧按「传统分割方法」和「语义分割模型」分组；样例、上传图像和视频取帧与其他工作台一致（单张图像上限 10 MiB、宽高各不超过 4096 像素）。切换方法会同步更新 `/experiments/segmentation/<algorithmId>`，刷新或前进后退保持选中项。

| 方法 | 可调参数 | 中间产物 |
| --- | --- | --- |
| 阈值分割 | 阈值来源 `mode`（fixed/otsu/adaptive）、固定阈值 `threshold`、局部窗口 `blockSize`、局部偏移 `offsetC` | 灰度与直方图、实际阈值标线 / Otsu 类间方差曲线 / 局部阈值图（点选像素，方向键微调）、像素对照、二值掩码与叠加 |
| 分水岭分割 | 去噪核 `kernelSize`、前景膨胀次数 `dilateIterations`、前景种子比例 `seedRatio` | Otsu 二值图、开运算、距离热图、前景种子、确定背景、未知带、区域标记、红色边界叠加 |
| 颜色 K-Means | 颜色簇数 `clusters`（2–16） | RGB 像素散点、簇标签伪彩图、簇中心色板、区域重着色 |
| DeepLabV3 (ResNet-50) | 固定设置 | 残差 Layer1–4、ASPP 的 1×1 / 膨胀率 12/24/36 / 全局池化五条分支、拼接投影、21 类得分 |
| LRASPP (MobileNetV3-Large) | 固定设置 | 高低层特征、全局池化门控、高低层分类响应、相加融合、21 类得分 |

每个可运行步骤提供「原理」「代码」「可视化」三块讲解；切换阈值模式时只显示当前模式适用的控件。语义分割结果展示原图、伪彩叠加、类别占比表（含背景，合计 100%）和边界图；点击类别行高亮该类别，调整透明度或清除筛选只改变渲染，不重新推理。全背景结果会明确提示。页面下方的「同图双模型对照」只对同一素材上的 DeepLabV3 与 LRASPP 配对，比较掩码边界、前景占比、设备、推理与总耗时。最终节点完成后显示对照，刷新时读取当前素材、权重与执行环境匹配的记录。

## CPU 与 MPS 联合验收

2026-12-09 在 Apple Silicon 上用 Chrome 检查了 1440×900 和 390×844 两种视口。CPU 和 MPS 各通过旧经典实验入口的 404 页、四项基础实验、单图特征切双图、自动加载样例、RANSAC 内点与矩阵、两种拼接融合、九种分类方法、五阶段特征图、Grad-CAM 候选对比及刷新恢复。窄屏通过同一工具条打开算法和全局控件抽屉。浏览器控制台和页面均无错误。

下面是窄屏复跑时从接口响应 `timingMs` 读取的单次耗时，单位为毫秒。两种环境均使用默认虎斑猫样例、Top-5，开启特征图和 Grad-CAM，模型已在桌面轮次加载。六种深度模型的参数和输入张量均在各自标记的设备上，三种传统分类器均在 CPU 上运行。总耗时包含解码、预处理、推理和解释。

| 模型 | CPU 推理 | MPS 推理 | CPU 解释 | MPS 解释 | CPU 总计 | MPS 总计 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| AlexNet | 55.2 | 121.4 | 19.3 | 42.1 | 81.0 | 170.5 |
| VGG-16 | 144.6 | 547.6 | 19.5 | 360.2 | 172.7 | 918.6 |
| GoogLeNet | 32.1 | 109.0 | 10.4 | 57.4 | 52.1 | 190.6 |
| ResNet-18 | 18.3 | 72.3 | 12.3 | 56.5 | 39.9 | 134.5 |
| MobileNetV3-Large | 72.4 | 311.5 | 10.1 | 42.9 | 91.5 | 362.2 |
| ViT-B/16 | 104.2 | 117.7 | 17.9 | 96.0 | 129.6 | 223.7 |

HOG + SVM 重新生成本地资产后，在 3925 张验证图像上的准确率为 59.16%，三个传统模型资产均通过 SHA-256 检查。CUDA 实机验收待在 NVIDIA GPU 主机完成。
