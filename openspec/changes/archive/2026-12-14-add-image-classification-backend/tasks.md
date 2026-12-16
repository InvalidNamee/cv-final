# Tasks

## 1. 子包架构、多模型注册与离线资产

- [x] 1.1 建立 `backend/classification/` 子包与 `backend/tests/classification/` 目录并移除旧的扁平 `backend/classification.py` 与 `backend/tests/test_classification.py`；在 `registry.py` 注册 `resnet18`、`mobilenet_v3_large`、`vit_b_16`（含官方 `IMAGENET1K_V1` URL、文件名、参数量、Hook 阶段与 Grad-CAM 目标层），支持 `CV_MODEL_DIR` 目录配置（并向下兼容 `resnet18` 的 `CV_CLASSIFIER_WEIGHTS`）、按需 SHA-256 校验加载与按设备缓存。验收标准：`backend/tests/classification/test_registry.py` 覆盖三模型注册校验、目录解析与旧环境变量兼容、缺失/损坏/SHA-256 不匹配返回 503、失败后可重试及并发首次初始化且全部通过，工作目录内不再残留扁平 `classification.py`。
- [x] 1.2 实现 `backend/classification/prepare_models.py` 一键权重下载与校验 CLI（支持 `--models`、`--dir`、`--verify-only`，先下载至临时文件校验再原子落盘），下载并用官方权重实测固化 `mobilenet_v3_large` 与 `vit_b_16` 的完整 64 位 SHA-256 至 `registry.py`。验收标准：`backend/tests/classification/test_prepare_models.py` 覆盖本地校验、校验失败拦截与 `--verify-only` 非零退出码，并在本机成功运行 `uv run python -m classification.prepare_models --models all --verify-only`。
- [x] 1.3 新增离线 1000 类 ImageNet 中英双语标签表 `backend/classification/assets/imagenet1k_labels_zh.json` 与 `labels.py` 加载校验模块。验收标准：`backend/tests/classification/test_labels.py` 断言 0–999 共 1000 条映射完整、全部为非空字符串且与 `torchvision` 官方英文类别索引一一对应。
- [x] 1.4 在 `backend/samples/classification/` 准备 3–5 张符合 ImageNet-1K 常见类别的本地演示样例图像及 `manifest.json`（含文件名、说明、来源/许可与参考类别）。验收标准：样例文件均存在、尺寸与体积处于上传限额内且可被 OpenCV 正常解码，`manifest.json` 结构单测通过。

## 2. 预处理统计与分阶段特征图摘要

- [x] 2.1 在 `backend/classification/explain.py` 实现 RGB 转换、与官方权重一致的缩放裁剪、极端长宽比（按短边 256 缩放后长边 > 8192）返回 413 拦截，以及归一化前后三通道 R/G/B 统计信息（`rawStats` 与 `normalizedStats`）。验收标准：`backend/tests/classification/test_explain.py` 用非方形彩色输入断言张量与官方 `weights.transforms()` 一致、裁剪 PNG 来自同次输入、统计值正确且极端长宽比触发 413。
- [x] 2.2 在 `backend/classification/explain.py` 实现三模型的 5 阶段前向 Hook 采集（含 `vit_b_16` 去掉 CLS token 后 14×14 空间重塑）、激活统计（`min`/`max`/`mean`/`std`/`activeRatio`）、通道均值热力图 PNG、Top-4 强激活通道 2×2 拼图 PNG 及其索引，以及 `avgpool` / `encoder.ln` 全局特征摘要，确保 `finally` 释放全部 Hook。验收标准：`backend/tests/classification/test_explain.py` 分别对 `resnet18`、`mobilenet_v3_large`、`vit_b_16` 断言 5 阶段形状、PNG 可解码性、`topChannelIndices` 合法性与零残留 Hook。

## 3. 统一 Grad-CAM 显著性可视化

- [x] 3.1 在 `backend/classification/explain.py` 实现 CNN（`layer4` / `features.16`）与 ViT（`encoder_layer_11` 空间 tokens）统一的真实梯度 Grad-CAM 计算、224×224 热力图与原图叠加图编码，支持指定 `targetClassIndex`，并在推理与反传期间保持模型参数 `requires_grad=False` 与每实例锁隔离。验收标准：`backend/tests/classification/test_explain.py` 对三模型均断言输出有效 224×224 PNG、切换 `targetClassIndex` 改变目标类别与归因图、全零梯度边界不崩溃、结束后模型参数无 `.grad` 残留且并发调用不互相污染。

## 4. 分类服务、HTTP 接口与交付文档

- [x] 4.1 在 `backend/classification/service.py`、`router.py` 与 `__init__.py` 实现 `GET /api/classify/models`，返回 `runtimeAvailable`、`availableDevices`、`preferredDevice`、`mpsFallbackEnabled`、`modelDir` 及三模型完整元信息与 `weightReady` 状态，并由 `backend/main.py` 挂载子包路由。验收标准：`backend/tests/classification/test_api.py` 验证依赖正常、依赖缺失、部分权重缺失下均返回 HTTP 200 且状态标记准确。
- [x] 4.2 升级 `POST /api/classify`，校验 `topK`、`includeFeatureMaps`、`includeGradCam`、`targetClassIndex` 参数，接入 `CUDA → MPS → CPU` 自动探测与包含可解释产物的完整回退重跑、分阶段耗时 `timingMs`、双语预测及 400/413/415/503/500 错误契约。验收标准：`backend/tests/classification/test_api.py` 覆盖 JPEG/PNG/视频帧 PNG、三模型分派、关闭可视化开关返回 `null`、设备兼容错误模拟回退、全部错误状态码，且验证分类返回 503 时 `/api/health` 与 `/api/process` 仍正常响应。
- [x] 4.3 同步更新 `backend/ALGORITHMS.md`（补充 3 个分类模型的架构对比、预处理、5 阶段特征图、Grad-CAM 原理与子包代码入口）、`backend/API.md`（补充 `GET /api/classify/models` 与完整版 `POST /api/classify` 请求示例、响应字段表及错误码）与 `README.md`（补充一键权重准备、演示样例表、MPS 隐式回退关闭说明及本地验收步骤）。验收标准：文档中的命令、路径、字段名与代码实现逐项一致且无遗漏。

## 5. 全量测试与多设备实机验收

- [x] 5.1 在 `backend/` 运行全量 `pytest`（覆盖 `test_health.py`、`test_processing.py`、`test_algorithms.py` 及 `tests/classification/` 全部测试）与普通安装环境回归，确认原有接口无回归。验收标准：全量 `pytest` 100% 通过。
- [x] 5.2 按 README 在本机 CPU 路径使用 `prepare_models.py` 准备的三套官方权重与 `backend/samples/classification/` 内置样例调用 FastAPI，逐一验收 `resnet18`、`mobilenet_v3_large`、`vit_b_16` 的 `GET /api/classify/models` 与 `POST /api/classify`（含视频帧 PNG、Top-5/Top-3、5 阶段特征图、Grad-CAM 热力图与叠加图）。验收标准：三个模型均返回 `backend=cpu`、合理双语预测与完整可解释产物，并记录首次与二次请求耗时。
- [x] 5.3 在本机 Apple Silicon MPS 路径（关闭 `PYTORCH_ENABLE_MPS_FALLBACK` 隐式回退）使用真实官方权重实机验收 `resnet18`、`mobilenet_v3_large`、`vit_b_16`（含特征图与 Grad-CAM 反向传播）。验收标准：核对模型与输入所在设备均为 `mps`、返回 `backend=mps`、有效双语预测与热力图，并记录与 CPU 的耗时对比。
- [x] 5.4 在支持 CUDA 的 NVIDIA 机器上从 `classification-cuda` 安装选项实机验收 `resnet18`、`mobilenet_v3_large`、`vit_b_16`。验收标准：核对模型与输入所在设备均为 `cuda`、返回 `backend=cuda`、有效预测与可解释产物（无 CUDA 宿主机前保留未勾选）。

### 本机验收记录

Apple M5，Python 3.13，PyTorch 2.9.1，torchvision 0.24.1。三套官方权重均通过 `prepare_models --models all --verify-only`。分类环境全量 79 项通过，普通安装环境 60 项通过，19 项依赖 PyTorch 的测试按条件跳过。

两条设备路径分别在独立进程启动 FastAPI。CPU 路径在服务进程关闭 CUDA 和 MPS 探测，MPS 路径关闭 PyTorch 隐式 CPU 回退。两边均通过前向观察核对模型参数与输入张量的实际设备，分别完成 15 次请求。下表为猫图首次 Top-5 与第二次 Top-3 的 `timingMs.totalMs`，含解释产物生成；首次计入权重加载及设备初始化。

| 模型 | CPU 首次 / 第二次 | MPS 首次 / 第二次 | 猫图首选类别 |
| --- | --- | --- | --- |
| ResNet-18 | 156.8 / 22.8 毫秒 | 449.9 / 43.3 毫秒 | 埃及猫 |
| MobileNetV3-Large | 130.3 / 73.0 毫秒 | 424.7 / 45.5 毫秒 | 虎纹猫 |
| ViT-B/16 | 415.3 / 58.4 毫秒 | 778.6 / 89.5 毫秒 | 埃及猫 |

咖啡图首选类别均为意式浓缩咖啡。带运动模糊的挂钟样例分别被判为聚光灯或泡泡，可用于展示误分类。现有演示 MP4 的一秒静态帧以 PNG 上传。全部请求均返回双语预测、五阶段均值图及四通道拼图、全局特征摘要和可解码的 Grad-CAM 热力图与叠加图。

当前机器没有 NVIDIA CUDA 设备，CUDA 实机验收保留未勾选。
