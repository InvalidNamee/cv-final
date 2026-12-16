# Tasks

## 1. 后端 GoogLeNet 全链路子模块捕获扩展（仅修改 `googlenet`）

- [x] 1.1 在 [registry.py](../../../backend/classification/registry.py) 将 `MODELS["googlenet"].detail_nodes` 扩展为完整 Inception v1 的 79 个 PyTorch 原生子模块（Stem 5 层 `conv1`/`maxpool1`/`conv2`/`conv3`/`maxpool2`、全部 9 个 Inception 块 `3a`–`5b` 各 8 项分支及拼接输出、以及 `maxpool3`/`maxpool4`），保持既有 5 阶段 `stages` 与本地权重校验不变；同步更新 [API.md](../../../backend/API.md) 与 [test_explain.py](../../../backend/tests/classification/test_explain.py)。验收标准：`cd backend && uv run pytest` 全量通过（0 警告），其中 `test_explain.py` 校验 `googlenet` 返回 79 个 `detailNodes` 键、合法 NCHW 形状与 112×112 / 226×226 PNG，并核对结束后所有模型模块 `_forward_hooks` 与参数梯度均已清空。

## 2. 前端独立 GoogLeNet 完整拓扑与自包含教学文案

- [x] 2.1 新增 [googlenetExperiment.ts](../../../frontend/src/algorithms/googlenetExperiment.ts) 并按真实 Inception v1 拓扑声明建模：保留 `preprocess-224`（通过 `parameterOverrides` 固定 `includeFeatureMaps: true, includeGradCam: true`，前端 `parameters` 仅保留 `[topKControl, targetClassControl]`），构建可折叠 `Stem`（默认折叠）、全部 9 个独立可折叠 4 分支 1×1 Bottleneck + Concat Inception Stage（默认展开 `inception-3a` 与 `inception-5b`，其余 7 块默认折叠并支持单块或一键全部展开）、阶段间 `maxpool3`/`maxpool4`、`global-pool`（`AdaptiveAvgPool2d((1, 1))`）与 `classify-head`，并将唯一主输出收敛至 `outputNodeIds: ['predictions']`；在 [classificationExperiments.ts](../../../frontend/src/algorithms/classificationExperiments.ts) 接入该定义而不改动其余 8 个分类算法，同时在 [pipelineCanvas.test.ts](../../../frontend/tests/workspace/pipelineCanvas.test.ts) 补充 `googlenet` 在默认态、全折叠态、部分折叠态与 9 块全部展开态的严格正交无碰撞断言。验收标准：`googlenet` 在全部 4 种展开/折叠态通过 `assertOrthogonalAndNonColliding`，其余 8 个模型结构与控件零变更。
- [x] 2.2 在 [googlenetExperiment.ts](../../../frontend/src/algorithms/googlenetExperiment.ts)（必要时复核 [classification.ts](../../../frontend/src/operations/backend/classification.ts)）为 GoogLeNet 全部步骤编写自包含、零歧义的「原理」「代码」文案：每层显式标明输入/输出通道、卷积核/池化尺寸、步长、填充、`1×1` Bottleneck 降维逻辑、`torchvision` `branch3` 的 `3×3` 实现说明、以及 `4a`/`4d` 训练期 `aux1`/`aux2` 旁路说明；「代码」直接展开标准 PyTorch `nn.Conv2d` / `nn.BatchNorm2d` / `nn.ReLU` / `nn.MaxPool2d` / `torch.cat` / `nn.AdaptiveAvgPool2d` / `nn.Linear` 定义；`global-pool` 与 `classify-head` 仅阐述 GoogLeNet 机制，并在 `classify-head` 「原理」完整闭合暴露参数 `topK` 与 `targetClassIndex`；在 [ClassificationWorkspace.test.ts](../../../frontend/tests/workspace/ClassificationWorkspace.test.ts) 增加自动化断言校验 GoogLeNet 仅暴露 `['topK', 'targetClassIndex']`（无 `生成特征图`/`生成 Grad-CAM` 开关且默认同时产出）、零 `register_forward_hook`、零 `branch3[1]`、零 `或 ViT`/`encoder.ln`。验收标准：`cd frontend && npm run build && npm test` 全量通过。

## 3. 全链路联调、浏览器实机与设备验收

- [x] 3.1 同时启动本机 FastAPI 后端与 Vite 前端，在 `1440×900` 与 `390×844` 视口实机浏览器访问 `/experiments/classification` 专项验收 `GoogLeNet`：核对右侧全局控件不再显示「生成特征图」与「生成 Grad-CAM」开关且运行后默认同时产出全 79 项特征与 Grad-CAM；核对默认仅展开 `inception-3a` 与 `inception-5b`、逐一检查 `conv1`、`inception3a`、`inception5b.branch3_conv` 与 `avgpool` 的「原理」「代码」「可视化」三栏清晰度与真实热力图、折叠/展开 `inception4a`、单步/全量运行单次会话缓存不重复发请求、主输出 `predictions` 内部堆叠 Grad-CAM 及候选类别切换对照，确认 Apple Silicon MPS 与受控 CPU 两种设备均真实输出 `backend=mps`/`cpu` 与 `detailNodes`（共 79 项），0 控制台与页面错误；若远程 CUDA 连通，顺带复测 `googlenet` 在 `cuda` 上 79 项采集的响应耗时并补充记录到 `README.md` 表格备注。验收标准：上述实机用例与 CPU / MPS /（可选 CUDA）测量记录核验无误。

## Workflow follow-up

- 待 GoogLeNet 样板体验验收满意后，执行 `/openspec-verify-change refine-googlenet-inception-v1` 与 `/openspec-archive-change refine-googlenet-inception-v1`，再决定是否按同等粒度逐一推广到其余 5 个深度网络。
