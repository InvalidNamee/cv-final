# Design

## Context

当前 Vue 页面只有健康状态，Vite 已把本地 `/api` 转发给 FastAPI；后端由 uv 管理，前后端分别已有 pytest 和 Vitest 测试。沿用这套启动和测试流程，保留 `GET /api/health`。变更范围见 `proposal.md`，行为见两份差量规格。

## Goals / Non-Goals

**Goals:** 让图像与视频选定帧走同一条同步处理链路，用少量直观的函数组织库调用，能从界面参数追到算法入口。

**Non-Goals:** 不建立媒体库、任务队列、通用插件系统或跨设备调度层。本次明确只走 OpenCV CPU，不加载 Torch，不做 GPU 选择、回退或 GPU 验收；接口返回实际执行后端，不能把 CPU 标为 GPU。

## Decisions

### 媒体与页面状态

- Vue 保留页首健康状态，新增媒体控件、算法与参数区、原输入与结果双栏。提供自备 JPEG/PNG、MP4（H.264）和内置样例，视频以主演示浏览器能解码的素材验收。
- 浏览器用对象 URL 直接预览本地文件；内置样例随前端静态资源提供。视频使用原生播放和进度控件，暂停且定位完成、画面可用时，才允许通过 Canvas 截取 PNG。记录截取时的播放时间；原帧和结果都针对静态截图，不跟随视频播放。相比上传整段视频后端解码，单帧复用同一图像接口且无需引入视频解码服务。取帧依照 [MDN Canvas 视频帧说明](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Using_images#using_frames_from_a_video)。
- 切换输入、方法或参数时使旧结果失效。每次运行记录输入、方法、参数和请求序号；只应用仍对应当前条件的响应。替换素材和结果时释放旧对象 URL。样例至少包括一张能演示低对比度与角点的图像及一段可定位的短视频，优先使用自制素材并记录用途。

### 处理接口

- 新增 `POST /api/process`，接收 multipart 的 `image`、`algorithm` 和 JSON 字符串 `params`。使用一条路由代替五套重复上传逻辑；后端按明确的算法标识分派，在独立模块集中放置可直接定位的 OpenCV 入口函数，不做动态插件。
- 成功返回 JSON：`imageBase64`（PNG 数据）、`algorithm`、`params`（实际生效值）和 `backend: "cpu"`。返回统一结果而不拆成元数据与图片两个请求；前端展示方法及参数。输入只在请求期间处理，不落盘、不发送到外部服务。
- 只接受可解码的 JPEG 或 PNG，基于文件内容验证，不只信任扩展名；单个处理输入限制 10 MiB，解码后宽高各不超过 4096 像素。后端独立验证算法标识、参数范围和阈值关系；预期的用户错误返回 4xx 和可展示的 `detail`，处理失败统一提示并允许重试，不为每个内部异常建分支。

### 算法与参数

在 uv 环境中加入 `opencv-python-headless` 和 multipart 所需依赖。经典处理均调用 OpenCV；矩阵常量、参数校验和结果标记由应用编排，不手写运算。

| 方法及标识 | 库调用与输出 | 参数约定 |
| --- | --- | --- |
| 高斯平滑 `gaussian` | `GaussianBlur`，输出平滑图 | `kernelSize`：3、5、7、9，默认 5 |
| 对比度调整 `contrast` | `convertScaleAbs`，正比例缩放并饱和截断，输出增强图 | `gain`：1.0–3.0，默认 1.5 |
| 预设核卷积 `convolution` | `filter2D`，输出滤波图；展示实际使用的 3×3 核 | `kernel`：锐化或均值，默认锐化 |
| Harris 角点 `harris` | 灰度化后用 `goodFeaturesToTrack(useHarrisDetector=True)` 获取角点，由绘图接口在原图标记 | `qualityLevel`：0.01–0.20，默认 0.01，其余检测参数固定并在算法说明列明 |
| Canny 边缘 `canny` | 灰度化后用 `Canny`，输出边缘图 | `low`、`high`：0–255 整数，且 `low < high`，默认 50、150 |

用库自带的 Harris 角点筛选代替手写响应峰值遍历。预设矩阵在两端作为少量固定值使用，接口回显实际使用的矩阵（放在卷积的结果参数中），测试核对界面展示和实际结果一致。

## Risks / Trade-offs

- 浏览器视频编解码能力不同、拖动后画面可能还没就绪 → README 说明支持的素材，截取前检查暂停和画面就绪，使用本机真实浏览器测试两次定位。
- Base64 增加响应大小 → 依靠单图、单请求和体积限制控制开销，不引入结果文件服务。
- OpenCV 依赖必须能在演示机安装 → 更新 uv 锁文件并验证目标机器安装，不增加 GPU wheel 或编译要求。
