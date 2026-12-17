# 图像分类

分类入口为 [classification/router.py](classification/router.py)，模型、权重和阶段定义在 [registry.py](classification/registry.py)，预处理与中间产物在 [explain.py](classification/explain.py)，设备选择与前向调用在 [service.py](classification/service.py)。

| 模型 | 架构 | 参数量 | 空间阶段（浅到深） | 全局摘要 |
| --- | --- | --- | --- | --- |
| ResNet-18 | 经典残差 CNN，使用加法连接跨过卷积块 | 11,689,512 | 初始卷积 `conv1` → `layer1` → `layer2` → `layer3` → `layer4` | `avgpool` 输出的 512 维向量 |
| MobileNetV3-Large | 轻量 CNN，结合深度可分离卷积、倒残差和通道注意力 | 5,483,032 | `features.0` → `features.3` → `features.6` → `features.12` → `features.16` | `avgpool` 输出的 960 维向量 |
| ViT-B/16 | Vision Transformer，使用 16×16 图块和全局自注意力 | 86,567,656 | `conv_proj` → 第 3、6、9、12 个编码块的输出 | `encoder.ln` 输出的 768 维 CLS token |

三个模型均使用 torchvision 官方 `IMAGENET1K_V1` 权重。输入解码后转为 RGB，短边缩放到 256 像素，中心裁剪到 224×224，像素值转为 `[0,1]`，按官方均值和标准差计算每通道的 `(x - mean) / std`。前端可用裁剪 PNG 对照归一化前后的三通道统计。分类分数由全量 1000 类 logits 做 Softmax 得到，再按概率取 Top-K。[torchvision 模型与预处理](https://docs.pytorch.org/vision/0.24/models.html)

每个空间阶段使用 PyTorch Hook 读取实际输出，统计激活分布与正值比例，生成通道均值热力图和按平均绝对激活选出的四通道拼图。ViT 的编码块输出去掉 CLS token 后，把 196 个图块按原顺序还原为 14×14 网格。不同热力图分别缩放至展示色阶，像素颜色适合观察同一张图内的相对强弱，绝对数值可对照激活统计。

Grad-CAM 针对指定类别的 logit 对目标层求真实梯度。把每通道梯度在空间维度上取平均作为权重，再对带权的通道求和并取 ReLU。图像经归一化、上采样和伪彩映射后与裁剪图叠加。两种 CNN 分别使用 `layer4`、`features.16`。ViT 使用最后一个编码块里自注意力前的 `encoder.layers.encoder_layer_11.ln_1`，此处的图块 token 仍能影响输出的 CLS token。五阶段特征图中的第 12 个编码块仍展示该块输出。[Grad-CAM 原始实现](https://github.com/ramprs/grad-cam) · [torchvision ViT 实现](https://github.com/pytorch/vision/blob/v0.24.1/torchvision/models/vision_transformer.py)

中文类别名按 ImageNet 索引来自 Chinese-CLIP 的标签文件，转为 JSON 并修订了个别译名。英文类名来自 torchvision 权重元数据。[中文标签来源](https://github.com/OFA-Sys/Chinese-CLIP/blob/master/datasets/ImageNet-1K/label_cn.txt) · [MIT 许可](classification/assets/Chinese-CLIP-LICENSE.txt)

### 经典 CNN

| 模型 | 参数量 | 五阶段 Hook | 全局与 Grad-CAM |
| --- | --- | --- | --- |
| AlexNet | 61,100,840 | `features.0/3/6/8/10` | `avgpool` 展平 9,216 维；`features.10` |
| VGG-16 | 138,357,544 | `features.4/9/16/23/28` | `avgpool` 展平 25,088 维；`features.28` |
| GoogLeNet | 6,624,904 | `conv1`、`inception3b`、`inception4c`、`inception4e`、`inception5b` | `avgpool` 展平 1,024 维；`inception5b` |

GoogLeNet 复用 torchvision 官方输入转换及推理结构。加载 SHA-256 匹配的官方权重时去除训练用辅助头参数。六模型的注册、权重链接与完整摘要见 [registry.py](classification/registry.py)。

### 传统分类

[prepare_traditional.py](classification/prepare_traditional.py) 用 Imagenette-320 的训练集拟合模型并在独立验证集计分。推理和特征图入口见 [traditional.py](classification/traditional.py)。短边和长边统一采样为 128×128，按 10 类本地权重预测。Imagenette 外的图像也会被分到这 10 类中。

| 方法 | 特征与分类器 | 中间产物 |
| --- | --- | --- |
| `bow_svm` | SIFT 描述子经 `MiniBatchKMeans` 映射到 64 个视觉词，L2 归一化词频后用 `LinearSVC`，对决策分数做 Softmax | SIFT 关键点图、词频、各类 SVM 决策分数 |
| `hog_svm` | OpenCV `HOGDescriptor` 使用 16 像素单元与 9 个无符号方向，特征经标准化后由 `SVC` 分类，分类概率用 `CalibratedClassifierCV` 校准 | 分块真实 HOG 响应图、方向分布、特征统计、各类 SVM 决策分数 |
| `lbp_color_tree` | 比较八邻域与中心灰度编码 LBP，归一化纹理直方图与 3 个 HSV 直方图，再交给 `DecisionTreeClassifier` | LBP 伪彩图、分布、叶节点类别比例、命中的阈值与路径 |

## 双图特征匹配与图像拼接

入口见 [matching/router.py](matching/router.py)，计算见 [matching/service.py](matching/service.py)。SIFT 使用 L2 距离，ORB 使用汉明距离。对每个图 A 描述子查找图 B 的两位近邻，用最近距离与次近距离之比剔除歧义。保留的匹配经 `cv.findHomography` 的 RANSAC 筛选，并估算图 B 到图 A 的齐次投影。预览展示粗匹配、内点、外点及矩阵。

拼接先用 `cv.perspectiveTransform` 投影角点，确定覆盖两图的画布并验证 4096 像素上限，再以 `cv.warpPerspective` 变换图像与有效像素掩膜。羽化用 `cv.distanceTransform` 得到到边缘的距离权重，均值融合让两张图在重叠区域使用相同权重。最终用 `cv.blendLinear` 合成。

单图 SIFT 提取入口为 `POST /api/matching/sift`，由 `cv.GaussianBlur` 与差分构造首组高斯 / DoG 尺度空间预览，再调用 `cv.SIFT_create` 检测关键点、分配主方向并生成 128 维梯度方向描述子。

## 目标检测

入口为 [detection/router.py](detection/router.py)。方法、权重与设备规则在 [registry.py](detection/registry.py)，传统实现在 [traditional.py](detection/traditional.py)，两阶段在 [faster_rcnn.py](detection/faster_rcnn.py)，单阶段在 [yolo.py](detection/yolo.py)，预览图与特征摘要共用 [explain.py](detection/explain.py)，参数校验和分发在 [service.py](detection/service.py)。

四项方法共用同一套单图接口、原图 `xyxy` 框和中英类别字段。深度模型各自读取权重类别表并映射为连续 COCO 80 类，跳过 `__background__` 与 `N/A` 占位索引；滑窗方法只有 `person`（行人）一个类别，选择性搜索只产生候选框。

### 滑窗 HOG + SVM

使用 OpenCV 默认行人检测器，不需要额外权重。图像长边超过 1600 像素时先降到工作尺度，按 `scale` 逐层缩小，直到窗口高度小于 128。每层调用 `cv.HOGDescriptor.detect`，窗口 64×128、元胞 8×8、块 16×16、块步幅 8、9 个无符号方向，描述子 15×7×4×9 = 3780 维。`winStride` 与块步幅 8 对齐，控制窗口密度；窗口坐标乘以当前层缩放比例还原到原图。

默认行人检测器是线性 SVM，判别分数为 `w·x + b`，按 `scoreThreshold` 保留候选。代表窗口在检测层按反射边界补齐 64×128 像素，再用 `HOGDescriptor.compute` 统计 9 方向能量并绘制元胞/块网格。候选框交给 `cv.dnn.NMSBoxes`，按 `nmsThreshold` 的 IoU 合并重叠框。小图、零检出和没有候选时都会在响应中给出说明。

### 选择性搜索

调用 `cv.ximgproc.segmentation.createSelectiveSearchSegmentation`，并用 `switchToSelectiveSearchFast` 或 `switchToSelectiveSearchQuality` 选择预设。为解决库不返回初始分区的问题，服务按同一预设的第一路复现 GraphSegmentation：HSV 图像，`sigma=0.8`、`k=150`、`min_size=100`，得到初始超像素标签图。

| 预设 | 图像通道 | 图分割 k 值 | 合并策略 |
| --- | --- | --- | --- |
| `fast` | HSV、Lab | 150、300、450 | 颜色+填充+纹理+尺寸；填充+纹理+尺寸 |
| `quality` | HSV、Lab、灰度、H 通道、RGB-I | 150、300、450、600、750 | `fast` 两组再加单独填充与单独尺寸 |

`process()` 返回的候选框按库顺序截取前 `maxCandidates` 个，不排序、不给分数。响应同时给出候选总数与展示数，前端不把它们标成检测结果。

### Faster R-CNN（ResNet-50 FPN V2）

使用 torchvision `FasterRCNN_ResNet50_FPN_V2_Weights.COCO_V1` 的本地权重 `fasterrcnn_resnet50_fpn_v2_coco-dd69338a.pth`。权重先核对 SHA-256，再以 `weights=None, weights_backbone=None` 构建网络并 `load_state_dict`。输入转为 RGB、缩放到 `[0,1]`，模型内置变换把短边缩放到 800、长边不超过 1333，再按 ImageNet 均值方差归一化。

推理时注册前向 Hook 采集 `backbone.body.layer1`–`layer4`、`backbone` 的 P2–P6、`rpn` 提议、`roi_heads.box_roi_pool` 的 256×7×7 对齐特征、`roi_heads.box_head` 的 1024 维特征与 `box_predictor` 的分类 logits、框偏移。FPN 同时接收 C2–C5。RPN 使用 P2–P6，筛选前各锚框的 Sigmoid 概率按全局排名展示。RoIAlign 从 P2–P5 选层，按模型坐标采样。提议框预览按补边前尺寸映射回原图。

RoI 分类对所有类别做 Softmax，再按权重元数据提取 80 个有效前景类。回归示例对应同一提议和原始类别列。用同次推理的偏移解码、裁界、去背景、过滤低分框和过小框，复原分类别 NMS 输入。分别显示抑制前、抑制后与截断后的数量。

三个参数直接写入最终 RoI 头：`scoreThreshold` → `roi_heads.score_thresh`，`nmsThreshold` → `roi_heads.nms_thresh`，`maxDetections` → `roi_heads.detections_per_img`。RPN 内部阈值保持 torchvision 默认，界面单独标注，避免与最终筛选混淆。

### YOLOv8n

使用 Ultralytics 8.3.200 加载本地 `yolov8n.pt` 权重，权重先核对 SHA-256。预处理用库的 `LetterBox((640, 640))` 等比缩放并补 114 灰边，补边偏移在解码后用于映射回原图。网络为 YOLOv8n 的 23 层结构：Conv、C2f、SPPF 骨干，两次上采样拼接与两次下采样拼接的颈部，最后接到三尺度检测头。

YOLOv8n 的层号固定，读取权重后核对 `Conv/C2f/SPPF/Detect` 类型；Hook 采集第 0、2、4、6、8、9、12、15、18、21 层与检测头的三个分类/回归分支。P3、P4、P5 的步长分别为 8、16、32，网格为 80×80、40×40、20×20；响应中给出每尺度最高类别分数、过阈值锚点数与 DFL 距离分布的期望值。

解码调用 `ultralytics.utils.nms.non_max_suppression`，参数映射为 `scoreThreshold → conf`、`nmsThreshold → iou`、`maxDetections → max_det`，再用 `scale_boxes` 去补边并映射回原图坐标。

### 权重、设备与错误

`CV_MODEL_DIR` 为深度权重根目录，默认 `backend/models/`。设备按 CUDA → MPS → CPU 选择；可识别的算子不支持或显存错误会记录原因并换下一设备重试，最终结果只报告实际设备。权重缺失、哈希不符和依赖缺失返回 503，参数或媒体错误返回 400/413，其余处理错误返回 500。滑窗与选择性搜索始终在 CPU 上执行。

## 图像分割

入口为 [segmentation/router.py](segmentation/router.py)。方法、权重与设备规则在 [registry.py](segmentation/registry.py)，传统实现在 [traditional.py](segmentation/traditional.py)，语义模型在 [deeplab.py](segmentation/deeplab.py) 与 [lraspp.py](segmentation/lraspp.py)，预处理、类别占比和掩码产物在 [semantic.py](segmentation/semantic.py)，预览与特征摘要共用 [explain.py](segmentation/explain.py)。

### 阈值分割

灰度图由 `cv.cvtColor` 得到并统计 256 级直方图。固定模式直接调用 `cv.threshold(gray, threshold, 255, cv.THRESH_BINARY)`；Otsu 模式调用 `cv.threshold(gray, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)`，服务另外用直方图累计值遍历候选阈值，计算 `ω₀ω₁(μ₀−μ₁)²` 并排除空类，给出实际阈值处的类间方差。局部模式调用 `cv.adaptiveThreshold(gray, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, blockSize, C)`，并用 `cv.blur(gray, (blockSize, blockSize), borderType=cv.BORDER_REPLICATE)` 减 C 生成同尺寸有符号阈值图，逐像素核对 `I > T` 与库输出完全一致。

二值掩码、原图叠加与前景占比来自同一次计算。像素对照表给出中心、四分之一位置、最暗与最亮等采样点的灰度、阈值和判定，便于逐点解释。

### 分水岭分割

灰度图经 Otsu 二值化后，用 `cv.morphologyEx(..., cv.MORPH_OPEN, kernel)` 去噪；`cv.distanceTransform(opened, cv.DIST_L2, 5)` 得到距离图。距离大于「最大值 × seedRatio」的像素作为确定前景，`cv.connectedComponents` 取种子；`cv.dilate(opened, kernel, iterations=iterations)` 得到膨胀区域 D。D 外为确定背景，D 内去掉确定前景后为未知带。标记整体加 1、未知带置 0 后保留副本，再调用 `cv.watershed(image, markers)`，`markers == -1` 即边界。无有效种子时跳过生长并提示调整参数。

### 颜色 K-Means

全图 RGB 像素展开为 N×3 浮点样本，调用 `cv.kmeans(samples, K, None, criteria, 3, cv.KMEANS_PP_CENTERS)`，得到标签图、中心与簇内平方距离和。按标签查伪彩色板标识区域，另按实际中心色重建量化图。散点抽取部分像素显示 R/G 通道分布和簇中心。K 限制为 2–16 且不能超过像素总数。

### DeepLabV3（ResNet-50）

使用 torchvision `DeepLabV3_ResNet50_Weights.COCO_WITH_VOC_LABELS_V1` 的本地权重，模型以 `aux_loss=True` 构建后加载官方状态字典。输入转为 RGB，短边缩放到 520 像素，缩放到 `[0,1]` 后按 ImageNet 均值方差归一化。

前向 Hook 采集 `backbone.layer1`–`layer4`、ASPP 的五条分支（1×1、膨胀率 12/24/36、全局池化）、`aspp.project` 的拼接投影和分类头输出。ASPP 每条分支 256 通道，拼接后经 1×1 卷积投影回 256 通道；分类头输出 21 类逐像素得分，双线性上采样到输入尺寸。

### LRASPP（MobileNetV3-Large）

使用 `LRASPP_MobileNet_V3_Large_Weights.COCO_WITH_VOC_LABELS_V1` 的本地权重。MobileNetV3-Large 以膨胀卷积构建骨干，Hook 读取低层细节与高层语义特征。`classifier.cbr` 把高层压到 128 通道，`classifier.scale` 经全局平均池化、1×1 卷积与 Sigmoid 得到通道门控；128 通道投影与门控相乘，双线性上采样到低层尺寸后再分类。低层直接通过 1×1 分类层。两路 21 类响应相加后上采样到输入尺寸。

### 掩码、类别占比与设备

两个语义模型统一使用 VOC 21 类顺序（含背景）。对 21 类得分取 argmax 得到无损类别索引图，用最近邻还原到原图尺寸；按全图像素统计每类像素数与占比（含背景，总和为 1），并生成预览尺寸的 RGBA 伪彩、单类透明掩码与边界图。全背景时明确提示未分出前景。

深度权重在 `CV_MODEL_DIR`（默认 `backend/models/`）下校验 SHA-256 后离线加载。设备按 CUDA → MPS → CPU 选择，可识别的算子不支持或显存错误会记录原因并换下一设备；传统方法始终在 CPU 上执行。缺少依赖或权重返回 503，参数与媒体错误返回 400/413，其他处理错误返回 500。

### ViT残差来源与阶段

16×16 图块卷积产生 196 个向量，拼入 CLS 并叠加位置编码后才进入第一个编码块。每块将注意力输出和块输入相加得到中间残差。第二次归一化仅送往 MLP，第二条捷径保留中间残差。两路相加后送入下一块，末端归一化后取 CLS 分类。输入摘要与分类共用一次前向，预览只排列 196 个空间位置。

## 实时人脸检测与多目标追踪

入口为 [tracking/router.py](tracking/router.py)。检测器清单与权重校验在 [registry.py](tracking/registry.py)，离线权重准备在 [prepare_models.py](tracking/prepare_models.py)，检测与 Kalman 多目标关联算法在 [mot.py](tracking/mot.py)，并发安全的会话生命周期管理在 [service.py](tracking/service.py)。

### 人脸检测器

- **YuNet（`cv2.FaceDetectorYN`）**：从 `CV_MODEL_DIR`（默认 `backend/models/`）加载经 SHA-256 校验的离线 ONNX 模型 `face_detection_yunet_2023mar.onnx`，同时输出人脸框 `[x, y, w, h]`、置信度以及 5 个面部关键点（右眼、左眼、鼻尖、右嘴角、左嘴角）。当启用 `bytetrack` 且 `lowScoreThreshold < scoreThreshold` 时，推理阈值下探至较低阈值以便后续双阶段筛选。
- **Viola-Jones Haar 级联（`cv2.CascadeClassifier`）**：加载 OpenCV 内置 `haarcascade_frontalface_default.xml`（免外置权重），灰度均衡化后调用 `detectMultiScale3(..., outputRejectLevels=True)` 并将级联拒绝权重映射至分数区间供阈值过滤；仅输出边界框（`landmarks` 为 `null`）。

### 多目标追踪（Kalman + ByteTrack / SORT）

- **状态空间与运动模型**：每条轨迹维护独立的 8 维匀速 `cv2.KalmanFilter`，状态向量为 `[cx, cy, w, h, vx, vy, vw, vh]`，观测向量为 `[cx, cy, w, h]`；仅保留最近 60 帧中心点用于轨迹绘制。
- **双模式关联**：通过 `scipy.optimize.linear_sum_assignment` 求解 IoU 代价矩阵的二分图最优匹配并过滤低于 `iouThreshold` 的配对。**ByteTrack** 先以 `score >= scoreThreshold` 的高分框匹配现有轨迹，再用 `[lowScoreThreshold, scoreThreshold)` 的低分框二次挽救未匹配轨迹，抑制短时遮挡或模糊带来的 ID 跳变；**SORT** 仅使用高分框做单阶段关联，便于同界面对比观察 ID 稳定性差异。
- **跳帧推理与会话隔离**：当 `detectInterval > 1` 且已存在活跃轨迹时，非关键帧跳过检测并仅调用 Kalman `predict()` 输出预测框（`predictedOnly: true`）。`SessionStore` 为每个会话维护独立锁、600 秒 TTL 与最多 32 个并发会话上限，全部追踪推理固定运行在 CPU。
