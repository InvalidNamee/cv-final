# 计算机视觉实验平台

本机运行的计算机视觉实验平台。当前前端入口展示 Canny 边缘检测，从图像或选定视频帧生成结果并逐步讲解原理。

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
- `frontend/src/algorithms/edge-detection/canny.ts` 声明 Canny 的具名数据端口、连线、参数绑定与教学步骤。`frontend/src/operations/opencv/definitions.ts` 定义可复用的 OpenCV 算子及默认参数。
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

Canny Demo 使用 `npm ci` 安装的 [OpenCV.js 4.12.0-release.1](https://www.npmjs.com/package/@techstark/opencv-js/v/4.12.0-release.1)（Apache-2.0）。Vite 从本机前端服务按需提供含 WASM 的脚本。公式使用 KaTeX（MIT）。

## Canny Demo

1. 打开[经典实验](http://127.0.0.1:5173/experiments/classic)，选择内置图像、JPEG、PNG 或 H.264 MP4 文件。内置样例位于 `frontend/public/samples/`，其中 `canny-shapes.png` 是本项目用 OpenCV 绘制的强弱轮廓样例。
2. 若选择视频，暂停在目标画面，点击「选取当前画面」。图片及视频帧都在浏览器内处理，单张图像上限为 10 MiB，宽高各不超过 4096 像素。
3. 设置低、高阈值，默认 50、150。阈值须为整数，且低阈值小于高阈值。点击「运行 Canny」，并排查看原图和边缘图。
4. 点选处理步骤可查看对应的节点详情。灰度图与平滑图标为实际产物，Sobel 图是从同一张平滑图计算的教学预览，方向以度为单位。抑制、双阈值和滞后连接使用标注的原理网格。结果区列出当前运行的素材、阈值与执行环境。

此 Demo 在浏览器 CPU 上运行，启动前端即可使用。后端健康状态独立显示。平滑、增强、卷积和特征提取仍属于课程交付范围，后端接口保留，前端入口待接入新工作区。

经典实验会在当前浏览器和站点记住所属分类的最近素材。用「已保存素材」可切回之前的图像或视频帧。刷新恢复的视频素材是已选取的静态帧及其时间。

Canny 阈值改动在点击「运行 Canny」后执行。配置为立即或防抖的参数可自动触发，防抖等待 300 ms。持久缓存按实际输入、算子、参数和执行环境复用，改 Canny 阈值时可复用预处理和 Sobel。浏览器空间不足时会提示本地保存未完成。

「运行历史」可以在刷新后打开已保存的实验。选一条成功记录和一条对比记录可查看各自的输入、结果与参数。使用「开始回放」和前后节点按钮查看实际计算、缓存命中、耗时和可用产物。历史查看只读，不触发算法重跑，也不改变当前素材和参数。
