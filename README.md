# 计算机视觉实验平台

本机运行的计算机视觉实验平台。经典实验页支持高斯平滑、直方图均衡化、预设核卷积、FAST 角点检测和 Canny 边缘检测，可用同一张图或视频帧逐步查看原理与实际产物。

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

首页可进入[经典实验](http://127.0.0.1:5173/experiments/classic)，导航栏可访问关于页并查看后端连接状态。

关于页提供章节目录、实验方法说明和 GitHub 仓库入口。导航中的「减少动效」开关会记住当前浏览器的偏好；窄屏从「设置」打开。若系统已要求减少动效，站内不能强制开启动效。

### 前端目录与测试

- `frontend/src/app/pipelineRegistry.ts` 集中注册算法、算子、执行环境、素材约束与展示组件。
- `frontend/src/algorithms/classicExperiments.ts` 注册经典实验的流程定义。`frontend/src/algorithms/edge-detection/canny.ts` 声明 Canny 的具名数据端口、连线、参数绑定与教学步骤。`frontend/src/operations/opencv/definitions.ts` 定义算子、参数和步骤讲解。
- `frontend/src/core/schema/` 定义素材、流程、展示与执行的数据契约。`frontend/src/core/pipeline/` 负责定义校验、拓扑编排、参数快照与教学视图投影。
- `frontend/src/core/execution/` 按拓扑顺序调用注册的执行实现。浏览器 CPU 实现位于 `frontend/src/executors/opencv/`，通过 OpenCV.js WASM 完成计算。
- `frontend/src/core/data/store.ts` 在当前会话按素材和运行分别管理资源。下游读取原始值，渲染器按需生成并缓存预览。替换素材、运行失效或退出工作区时释放对应资源，使用中的资源在操作完成后释放。
- `frontend/src/workspace/` 根据定义组装控件、结果、讲解和代码公式。`frontend/src/features/media-input/` 负责素材选择、视频播放和取帧。
- `frontend/tests/` 按被测模块存放单测。

### 接入新流程

1. 参照 Canny 定义素材角色、输入输出、数据节点、操作实例和具名端口连线。教学步骤按讲解顺序排列，执行顺序由连线决定。
2. 在 `pipelineRegistry.ts` 注册算法定义。已有算子可以直接引用，同一算子的实例可分别配置和调参。新增算子时注册端口和参数定义，并为目标执行环境提供具名端口的实现。
3. 通过 `PipelineWorkspace.vue` 传入注册表、算法 ID 和执行环境 ID。根据需要在数据节点和教学步骤中引用已注册的渲染器与讲解器。
4. 在 `frontend/tests/` 添加流程测试。可参考 `tests/workspace/PipelineWorkspace.test.ts` 中只追加定义、复用两个高斯实例的例子。

在 `frontend/` 下运行 `npm run test` 和 `npm run build`。

经典实验使用 `npm ci` 安装的 OpenCV.js。Vite 从本机前端服务按需提供含 WASM 的脚本。公式使用 KaTeX（MIT）。[OpenCV.js 4.12.0-release.1](https://www.npmjs.com/package/@techstark/opencv-js/v/4.12.0-release.1)

## 经典实验工作台

1. 打开[经典实验](http://127.0.0.1:5173/experiments/classic)，从左侧选择已注册算法。工具条的「选择素材」支持内置样例、已保存素材、本地 JPEG、PNG 和 H.264 MP4。视频在弹窗中播放和暂停，点击「选取当前画面」确认静态帧。图片及选定帧由浏览器处理，单张图像上限为 10 MiB，宽高各不超过 4096 像素。
2. 点击横向流程里的操作或缩略图，展开本步输入、输出、实际数值和检查器。通过「显示方式」切换图像、像素栅格、行曲线、热力图和数值表。点击图像或修改 X、Y，可在相关视图中查看同一坐标。点击柱或表格行可在相关图表中追踪同一灰度级。
3. 「运行全部」按依赖执行流程。「单步运行」从选中的操作或图像生产节点开始，每次处理一个操作，无显式选择时从第一个可运行的待处理节点开始。若缺少前序输入，按界面提示先运行对应操作。切换经典实验时可继续用当前素材。
4. 同一浏览器与站点会按分类记住素材。刷新、重新进入工作区或选回已保存的素材时，当前流程会从同一分类、素材、算法版本和执行环境的最近兼容运行恢复参数和可用节点。缩略图和详情可直接查看，缺少产物的分支可以继续单步。恢复只读取已有数据，继续执行时另建运行记录。用底部「运行历史」按节点回放，或在中央比较当前成功结果与历史、两次成功的历史。

五个实验均可用静态图像或选定的视频帧，使用浏览器 CPU 上的 OpenCV.js WASM。旧版本仍可在历史中查看。当前版本的兼容记录还会恢复卷积核、灰度分布、查找表和角点等原始数值产物。[经典教学算子](frontend/src/operations/opencv/teaching.ts) · [执行实现](frontend/src/executors/opencv/operations.ts)

| 实验 | 样例与参数 | 步骤、输出和库调用 |
| --- | --- | --- |
| 高斯平滑 | 示例图像。核大小 3、5、7，默认 5 | 浮点单位脉冲经 `cv.GaussianBlur` 生成实际权重，灰度图经 `cv.filter2D` 与 8 位转换得到平滑图。在「卷积乘加」对照邻域、核、逐格乘积与实际输出。试选 (0, 0) 查看反射取样 |
| 直方图均衡化 | 低对比度图像。映射由输入分布确定 | `cv.calcHist` 统计频数，`cv.integral` 计算累计计数，再缩放并量化为 `cv.LUT` 使用的整数表。点击频数柱，查看该灰度的累计比例、浮点映射和双列连线。「均衡前后灰度分布」对照两张图和同尺度直方图 |
| 预设核卷积 | 示例图像。均值核或锐化核，默认均值核 | `cv.filter2D` 生成带符号响应，`convertTo` 生成 8 位输出。切核前后查看同一位置，比较各项乘积和饱和处理 |
| FAST 角点检测 | 示例图像。阈值 1–100，默认 20 | `cv.FastFeatureDetector` 给出抑制前后坐标，`cv.circle` 标记保留点。在「抑制前候选」查看 16 点圆环，在「保留角点」对照筛选结果 |
| Canny 边缘检测 | 示例图像或视频帧。低、高阈值默认 50、150，要求 `0 ≤ 低阈值 < 高阈值 ≤ 255` | 选择步骤输出的「局部计算证据」，沿同一坐标查看 RGB、平滑权重、`cv.Sobel` 响应、`cv.cartToPolar` 的方向、`cv.Canny1` 的细化结果、`cv.threshold` 的强弱分类和 `cv.connectedComponents` 的八连通区域 |

Canny 修改阈值后可继续复用预处理、梯度和细化产物，只重新计算双阈值分类和滞后连接。缓存按实际输入、参数、算子和执行环境匹配。视频恢复的是已选取的静态帧及其时间。浏览器空间不足时会提示本地保存未完成。
