# Design

## Context

现有 ClassificationPage 负责路由、分类素材和模型状态，PipelineWorkspace 负责交互，Python 执行器对接本地 FastAPI。目标检测沿用这些职责。docs/platform-algorithms.md 第 7 节确定方法范围。

## Goals / Non-Goals

**Goals:**
- 提供独立 detection 分类，学生能从相同素材逐步追踪各方法并对比目标框与耗时。

**Non-Goals:**
- 不另建工作台或推理引擎，不训练模型，不处理连续视频流，不改旧算法行为。

## Decisions

### 1. 分类只提供配置和业务产物

在 frontend/src/app/pipelineRegistry.ts 注册分类、算法、产物及渲染器。页面通过 useAlgorithmRoute、PYTHON_BACKEND、experimentDatabase 和 backendDemos 接入已有工作台。沿用可折叠 3D DAG，保留真实分支。每个操作绑定同色控件、公式或方法示意、对应库调用和本步可视化。先显示主结果，辅助图表向下堆叠，复用已有图表与表格组件。

### 2. 一次计算，按节点读取

沿用 classification 的本地接口模式，在 backend/detection/ 挂载 /api/detection。GET /samples、/samples/{filename} 和 /models 提供分类素材和可用性，POST 分类根路径提交单图或选定帧、算法和参数。响应包含版本、原图尺寸、设备、回退原因、耗时和按步骤标识组织的产物。前端 api/detection.ts 接入 executors/backend/operations.ts。

同一请求共享计算结果，单步只提交当前节点的 DataRef 到运行状态，避免每步重复推理。按素材内容、算法及权重版本、计算参数和执行环境隔离缓存。刷新恢复兼容记录，忽略过期响应。对照读取同一素材两模型最近兼容结果，缺项引导运行。分别显示参数、实际设备和相同口径的计算耗时，排除加载、网络和渲染。

### 3. 方法、控件与产物

#### sliding_window_hog

原图 → 尺度金字塔 → 滑窗 → HOG → SVM → 合并候选 → NMS。用 cv.resize、HOGDescriptor.detect 与默认行人检测器逐尺度获取未分组窗口和分数，按实际缩放比例映回原图。scale 大于 1，winStride 与块步幅对齐，分别影响尺度覆盖和窗口密度。用同尺度代表窗口的 compute 描述子展示块归一化和方向分布，解释 w·x+b 与分数阈值。用 OpenCV NMSBoxes 展示 IoU 阈值影响，保留框下堆叠抑制前框与数量。小于检测窗口时给出尺寸提示。

#### selective_search

原图 → 初始过分割 → 多策略层次合并 → 候选框 → Top-N。调用 ximgproc.segmentation 的 createSelectiveSearchSegmentation 和 fast/quality 预设。按所用 OpenCV 版本的预设复现首路颜色空间与 GraphSegmentation 参数，展示 processImage 得到的初始分区并注明对应分支。解释颜色、纹理、尺寸和填充相似度，库未暴露的合并过程只用方法示意。process 返回顺序截取前 N 项，下附候选总量和显示量，禁止按置信度解读。

#### fasterrcnn_resnet50_fpn_v2

torchvision 输入变换 → ResNet-50 残差阶段 → FPN 横向连接和自顶向下融合 → RPN 锚框评分、偏移和筛选 → 多尺度 RoIAlign → 分类与框回归双分支 → 分类别 NMS → 原图框。以真实特征切片、提议框、对齐区域和分类分数解释各阶段。三个参数绑定最终 RoI 头的 score_thresh、nms_thresh 和 detections_per_img，区分 RPN 内部阈值。

#### yolov8n

Ultralytics 本地 pt → 等比缩放补边 → 卷积、C2f 与 SPPF → 上采样拼接与下采样融合 → P3/P4/P5 分类和回归头 → 距离分布解码 → NMS → 去补边还原。捕获模型模块实际输出，叠放各尺度响应和解码框。scoreThreshold、nmsThreshold、maxDetections 分别映射 conf、iou、max_det，两模型原理栏分别解释低分过滤、IoU 抑制和数量截断。

两模型以各自权重类别表映射 COCO 80 类，跳过背景和占位索引。统一原图 xyxy、类别、中英名称和分数，叠加图下放明细和计数。成功零框保留空列表与原图。

### 4. 本地模型和设备

传统方法使用 OpenCV CPU。深度方法复用 uv 下现有 Torch 与 torchvision 环境，按 CV_MODEL_DIR 清单预检本地文件和哈希，按需加载，推理请求不下载。按 CUDA → MPS → CPU 选择，设备不可用或算子不支持时回退并记录原因。输入、权重及服务错误分别反馈，允许重试。缺少可选依赖只禁用对应方法。

### 5. 算法流程与中间产物校验

#### HOG 边界窗口

按检测层的 padding 和边界规则补齐图像，再以平移后的坐标取窗。显示框的裁剪不能改变描述子输入。

#### 初始图分割判据

令 Int(C) 为区域最小生成树最大边权，单点取零。按边权升序，跨区域边权不超过 min(Int(A)+k/|A|, Int(B)+k/|B|) 时合并。σ 控制预平滑，最小区域处理另列。

#### RoI 分类概率

每行 logits 按类别归一化，保留原始列号用于回归，通过权重元数据映射连续类别编号。公式和示例与同次推理一致。

#### 提议框坐标还原

RoIAlign 保留模型坐标。仅展示副本按 image_list.image_sizes 中补边前的高宽分别还原并裁剪，绘图和列表共用该副本。

#### 分类别抑制前后对照

对照 RoIHeads 的解码、裁界、去背景、严格分数过滤和小框过滤顺序。记录 batched_nms 输入、保留索引与截断结果。预览采样不改变总数，RPN 产物单列。

#### 锚框评分与前景回归

各层原始锚框 logits 分别取 Sigmoid 后合并取 Top-K，标明是筛选前排名。回归按提议、原始类别列、四个偏移量重排，按展示分类项取值。

#### Faster R-CNN 多尺度依赖

残差骨干阶段导出 C2、C3、C4、C5，分别连接 FPN 的四个输入端口。FPN 通过横向连接和自顶向下融合生成 P2–P5，从 P5 最大池化得到 P6。RPN 使用 P2–P6 生成提议框。RoIAlign 同时接收 FPN 的 P2–P5 和 RPN 的模型坐标提议框，按区域尺度选层采样。操作端口、DAG 边和阶段边界保持一致，折叠只聚合展示，展开恢复原始连接。

#### YOLOv8n 多尺度依赖

SPPF 与骨干 P4 融合为第 12 层，再与骨干 P3 融合为第 15 层。下采样分别复用第 12 层和 SPPF，生成第 18、21 层。预测头接收第 15、18、21 层。

## Risks / Trade-offs

- 大型特征会拖慢历史恢复。只存形状、代表通道预览及解释所需数值，标明采样范围，运行结束释放钩子。
- Ultralytics 与 OpenCV 发行包可能重复提供 cv2。用 uv 统一为 opencv-contrib-python-headless，处理传递依赖，锁定兼容版本并在干净环境回归旧实验与 YOLO。

## Migration Plan

新增分类注册、路由和 API，沿用现有记录格式。先验证 contrib 替换再启用新入口。回退时撤销本分类注册、接口和专属依赖变化，保留其他分类及历史。
