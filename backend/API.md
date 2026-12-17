# 后端接口

## 本地图像分类接口

### 查询模型

在 `backend/` 启动服务后查看本机模型状态。

```sh
curl -fsS http://127.0.0.1:8000/api/classify/models
```

`GET /api/classify/models` 在缺少分类依赖或权重时也返回 HTTP 200。

| 字段 | 内容 |
| --- | --- |
| `runtimeAvailable`、`availableDevices`、`preferredDevice` | 分类依赖可用状态、按优先级排列的设备、首选设备。依赖不可用时设备列表为空，首选设备为 `null`。 |
| `mpsFallbackEnabled`、`modelDir` | PyTorch 隐式 MPS 回退开关状态与当前权重目录。 |
| `models[]` | 每项包含 `id`、`name`、`family`、`description`、`weights`、`inputSize`、`parameterCount`、`weightFilename`、`weightSha256`、`weightPath`、`weightReady`、`stages`、`defaultParams`、`supportedParams`。 |
| `models[].weightReady` | 所选本地路径的文件存在且通过 SHA-256 校验。权重就绪与运行时就绪分别报告。 |
| `models[].stages[]` | 有序的 5 个阶段，每项含 `id`、`label`、`layerName`。 |
| `models[].supportedParams` | 参数名对应的约束，整数参数含 `type`、`min`、`max`，布尔参数含 `type`。 |

### 执行分类

`POST /api/classify` 接收单个 `image`（JPEG、PNG 或已选视频帧 PNG）、`algorithm`（模型清单中的 9 个标识之一）和 JSON 字符串 `params`。提交 `{}` 使用默认值。

| 参数 | 值与默认行为 |
| --- | --- |
| `topK` | 1–10 的整数，默认 5。 |
| `includeFeatureMaps` | 布尔值，默认 `true`。 |
| `includeGradCam` | 布尔值，默认 `true`。 |
| `targetClassIndex` | 0–999 的整数。省略时使用本次首选类别，参数快照中记为 `null`。仅在启用 Grad-CAM 时使用。 |

```sh
curl -fsS http://127.0.0.1:8000/api/classify \
  -F 'image=@samples/classification/chelsea.png' \
  -F 'algorithm=vit_b_16' \
  -F 'params={"topK":3,"includeFeatureMaps":true,"includeGradCam":true,"targetClassIndex":281}'
```

| HTTP 200 字段 | 内容 |
| --- | --- |
| `algorithm`、`name`、`family`、`weights` | 模型标识、显示名称、架构族与权重标识 `IMAGENET1K_V1`。 |
| `backend`、`params` | 完成本次推理与解释计算的设备 `cuda`、`mps` 或 `cpu`，以及生效参数快照。 |
| `deviceFallback` | 深度模型发生回退时给出尝试过的设备、兼容性或显存原因及最终设备。无需回退时为 `null`，旧响应和传统模型可省略。 |
| `input` | 解码后的 `width` 与 `height`。 |
| `preprocessing` | `cropImageBase64` 为归一化前的 224×224 RGB 裁剪图，`tensorShape` 为 `[1,3,224,224]`，`mean`、`std` 为归一化参数。`rawStats` 和 `normalizedStats` 各含 `R`、`G`、`B`，每通道提供 `min`、`max`、`mean`、`std`，其中 `rawStats` 的值来自转换至 `[0,1]` 后、归一化前的张量。 |
| `predictions[]` | 按概率降序排列，含 `classIndex`、`label`、`labelZh`、`logit`、`score`。概率基于全量 1000 类 Softmax。 |
| `featureMaps.stages[]` | 5 个空间阶段，各含 `id`、`label`、`layerName`、`shape`（NCHW）、`activationSummary`（`min`、`max`、`mean`、`std`、`activeRatio`）、`meanMapBase64`（112×112）、`topChannelsBase64`（226×226）及从左上到右下的 `topChannelIndices`。 |
| `featureMaps.detailNodes` | 以架构子模块 `nodeKey` 为键的字典，记录 6 个深度模型全架构中间激活统计、均值热力图与通道拼图（`googlenet` 79 项、`alexnet` 8 项、`vgg16` 18 项、`resnet18` 29 项、`mobilenet_v3_large` 69 项、`vit_b_16` 61 项），结构与 `stages[]` 单项一致。 |
| `featureMaps.globalFeature` | `layerName`、`shape`（展平后的向量形状）、`l2Norm`、`mean`、`std`、`activeRatio`。关闭特征图时，整个 `featureMaps` 为 `null`。 |
| `gradCam` | `method` 为 `grad-cam`，包含 `layerName`、`targetClassIndex`、`targetLabel`、`targetLabelZh`、`heatmapBase64` 和 `overlayBase64`（均为 224×224）。关闭时为 `null`。 |
| `timingMs` | 服务端毫秒数，含 `decodeMs`、`preprocessMs`、`inferenceMs`、`explainMs`、`totalMs`。首次推理计入权重加载与初始化，解释阶段计入 Grad-CAM 反传和特征图渲染。 |

所有图像字段为无 data URL 前缀的 PNG Base64。设备按 CUDA、MPS、CPU 排序。发生可识别的设备兼容或显存错误时，在下一设备重新执行模型前向和解释计算。启用 PyTorch 的 MPS 隐式 CPU 回退时跳过 MPS。

错误响应格式为 `{"detail":"原因"}`。

| 状态码 | 原因 |
| --- | --- |
| 400 | 表单字段、模型、参数或图像内容无效。 |
| 413 | 图像超过 10 MiB、原始宽或高超过 4096 像素，或短边缩放至 256 后长边超过 8192 像素。 |
| 415 | 请求缺少 multipart 格式。 |
| 503 | 分类依赖或本地权重不可用。 |
| 500 | 无法完成推理或解释产物生成。 |

安装、权重准备与实机检查步骤见 [README](../README.md#本地图像分类)。

### 传统分类与样例

模型清单共有九项。每项新增 `group`（`traditional`、`classic-cnn` 或 `modern`）、`paradigm`（`traditional` 或 `deep`）、`labelSpace`（`imagenette-10` 或 `imagenet-1k`）与 `availableDevices`。顶层设备字段描述 PyTorch 运行时，传统模型自行报告 CPU 可用。传统条目另含 `classes`、`featureCount` 和已准备资产的 `valAccuracy`。经典 CNN 为 `alexnet`、`vgg16` 和 `googlenet`，现代模型为 `resnet18`、`mobilenet_v3_large` 和 `vit_b_16`。

传统分类的 `algorithm` 可为 `bow_svm`、`hog_svm` 或 `lbp_color_tree`。参数用 `topK`，切换关闭的解释开关也可兼容调用。响应 `backend` 为 `cpu`，`preprocessing`、`featureMaps` 与 `gradCam` 为 `null`。`traditionalArtifacts` 包含 128×128 标准化预览图 `resizedImageBase64`（`hog_svm` 另含灰度图 `grayImageBase64`）、实际特征图 `imageBase64`、各 `histograms`、10 类 `decisionScores` 与决策树 `decisionPath`。视觉词袋另含 `keypointCount`，HOG 另含向量统计 `summary`。传统预测 `logit` 为决策函数值或叶节点类别比例。深度模型的 `traditionalArtifacts` 为 `null`。所有模型路径仅校验读取本地资产。

```sh
curl -fsS http://127.0.0.1:8000/api/classify \
  -F 'image=@samples/classification/parachutes.jpg' \
  -F 'algorithm=hog_svm' \
  -F 'params={"topK":3}'
```

`GET /api/classify/samples` 提供样例元信息（`filename`、`description`、`referenceClass`、`source`、`license`、`author`）及本地图片 `url`。图片地址可直接取相应 JPEG 或 PNG。

## 双图特征匹配与拼接

`GET /api/matching/samples` 返回内置重叠样例组，含 `id`、`title`、`description`、`imageA`、`imageB`、`source` 和可直接读取图像的 `imageAUrl`、`imageBUrl`。

`POST /api/matching/match` 与 `POST /api/matching/stitch` 均接收 `multipart/form-data`，需要 `imageA`、`imageB` 及 `params`。两张图各支持 JPEG、PNG 或视频静态帧 PNG，各自最大 10 MiB，解码宽高各不超过 4096 像素。

| 参数 | 值与默认值 |
| --- | --- |
| `detector` | `sift`（默认）或 `orb` |
| `ratioThreshold` | 0.50–0.95，默认 0.75 |
| `ransacThreshold` | 1.0–10.0 像素，默认 4.0 |
| `maxMatches` | 10–200 整数，默认 60，仅限制预览画线条数 |
| `blendMode` | 拼接专用，`feather`（默认）或 `average` |

```sh
curl -fsS http://127.0.0.1:8000/api/matching/stitch \
  -F 'imageA=@samples/matching/texture-a.jpg' \
  -F 'imageB=@samples/matching/texture-b.png' \
  -F 'params={"detector":"orb","blendMode":"feather"}'
```

两接口返回 `backend=cpu`、生效 `params`、`timingMs`（解码 `decodeMs`、检测 `detectMs`、匹配 `matchMs`、几何筛选 `ransacMs`、渲染 `renderMs`、总耗时 `totalMs`），及以下结果：

- `keypointsA`、`keypointsB` 各含 `count`、`imageBase64`。
- `rawMatchCount`、`goodMatchCount`、`inlierCount`、`inlierRatio` 记录筛选数量与内点率。
- `rawMatchesImageBase64` 为最邻近描述子连线预览，`inliersImageBase64` 用绿、灰分别标示 RANSAC 内外点，`homography` 为图 B 到图 A 的 3×3 变换矩阵。
- 拼接额外返回原尺寸 `warpedBImageBase64`、`stitchedImageBase64`、`stitchedSize`（`width`、`height`）和 `timingMs.stitchMs`。

错误格式为 `{"detail":"原因"}`。参数或媒体无效返回 400，图像或请求体超限返回 413，非 multipart 返回 415，匹配不足、估计退化及拼接画布超限返回 422，处理故障返回 500。

### 单图 SIFT 局部特征提取

`POST /api/matching/sift` 接收 `multipart/form-data`，包含单张图像 `image`（JPEG/PNG/静态视频帧，`<= 10 MiB`、宽高 `<= 4096px`）与 JSON 字符串 `params`。

| 参数 | 值与默认值 |
| --- | --- |
| `nfeatures` | 50–1000 整数，默认 200 |
| `nOctaveLayers` | 2–5 整数，默认 3 |
| `contrastThreshold` | 0.01–0.12，默认 0.04 |
| `edgeThreshold` | 3.0–20.0，默认 10.0 |
| `sigma` | 0.8–2.4，默认 1.6 |

返回 `backend="cpu"`、生效 `params`、`timingMs`（含 `decodeMs`、`scaleSpaceMs`、`detectMs`、`renderMs`、`totalMs`）、`grayImageBase64`、`gaussianPyramidImageBase64`、`dogPyramidImageBase64`、`keypointsRichImageBase64`、`keypointCount`、`keypoints`（前 20 个高响应关键点 `x`/`y`/`size`/`angle`/`response`/`octave`）、`descriptorShape`（`[N, 128]`）与 `descriptorsPreview`（`mean`、`std`、`l2NormMean`、`heatmapImageBase64`、`rows`）。参数或图像无效返回 400，超限返回 413，非 multipart 返回 415。

## 本地目标检测接口

### 查询方法与权重

`GET /api/detection/models` 在缺少依赖或权重时也返回 HTTP 200。顶层字段：

| 字段 | 内容 |
| --- | --- |
| `runtimeAvailable`、`availableDevices`、`preferredDevice` | PyTorch 检测依赖状态与按 CUDA、MPS、CPU 排序的设备。 |
| `yoloAvailable`、`selectiveSearchAvailable` | Ultralytics 与 OpenCV contrib `ximgproc` 是否可用。 |
| `mpsFallbackEnabled`、`modelDir` | MPS 隐式回退开关与权重目录。 |
| `methods[]` | 四项方法，含 `id`、`name`、`group`（`traditional`/`deep`）、`family`、`paradigm`、`labelSpace`、`parameterCount`、`stages`、`dependencyReady`、`availableDevices`、`weightReady`、`weightPath`、`weightFilename`、`weightSha256`、`defaultParams`、`supportedParams`。 |

`GET /api/detection/samples` 返回内置样例的 `filename`、`description`、`objects`（`label`、`labelZh`）、`source`、`license`、`author` 和可直接读取图片的 `url`。`GET /api/detection/samples/{filename}` 只提供清单中登记的文件。

### 执行检测

`POST /api/detection` 接收 `multipart/form-data`：单张 `image`（JPEG、PNG 或视频静态帧 PNG，最大 10 MiB、宽高各不超过 4096 像素）、`algorithm` 和 JSON 字符串 `params`。提交 `{}` 使用各方法默认值。

| 方法 | 参数（范围，默认值） |
| --- | --- |
| `sliding_window_hog` | `scale` 1.05–2.0（1.05）、`winStride` 8–64 且为 8 的倍数（16）、`scoreThreshold` −0.5–1.5（0.5）、`nmsThreshold` 0.1–0.9（0.3） |
| `selective_search` | `strategy` `fast` 或 `quality`（`fast`）、`maxCandidates` 10–500（100） |
| `fasterrcnn_resnet50_fpn_v2` | `scoreThreshold` 0.05–0.95（0.5）、`nmsThreshold` 0.1–0.95（0.5）、`maxDetections` 1–100（20） |
| `yolov8n` | `scoreThreshold` 0.05–0.95（0.25）、`nmsThreshold` 0.1–0.95（0.5）、`maxDetections` 1–100（20） |

```sh
curl -fsS http://127.0.0.1:8000/api/detection \
  -F 'image=@samples/detection/chelsea.png' \
  -F 'algorithm=yolov8n' \
  -F 'params={"scoreThreshold":0.25,"nmsThreshold":0.5,"maxDetections":20}'
```

所有方法共用的 HTTP 200 字段：

| 字段 | 内容 |
| --- | --- |
| `algorithm`、`name`、`family`、`group`、`paradigm`、`labelSpace` | 方法标识与分类信息；深度模型为 `coco-80`，滑窗为 `person-hog`，选择性搜索为 `region-proposals`。 |
| `backend`、`deviceFallback` | 实际执行设备；发生设备回退时为回退原因，否则为 `null`。 |
| `params`、`input` | 生效参数快照与解码后的 `width`、`height`。 |
| `detections[]` | 原图 `xyxy` 框、`classIndex`、`label`、`labelZh`、`score`。选择性搜索不产生检测框，此数组为空。 |
| `detectionCount`、`empty`、`message` | 检测框数量；成功但无框时 `empty=true` 并给出提示。 |
| `candidates` | 选择性搜索的 `total`、`shown`、`boxes`，候选不是检测结果；其他方法为 `null`。 |
| `artifacts` | 按步骤标识组织的真实中间产物，见下表。 |
| `timingMs` | `decodeMs`、`preprocessMs`、`inferenceMs`、`postprocessMs`、`totalMs`。深度模型的 `inferenceMs` 统计同步后的前向计算（含输入传输和特征钩子），不含模型加载、预览绘制或网络传输。`totalMs` 统计后端请求处理总时间。 |

| 方法 | `artifacts` 键与内容 |
| --- | --- |
| 滑窗 HOG | `pyramid`（层级、每层窗口数、工作尺度）、`windows`（采样总数、步幅、密集窗口图）、`hog`（代表窗口、3780 维描述子统计、9 方向分布、窗口图）、`scores`（判别分数直方图与 Top 分数）、`nms`（抑制前后数量与叠加图）、`overlay`（最终框叠加图与原图尺寸）。 |
| 选择性搜索 | `segmentation`（初始分区标签图、区域数、HSV/k/min_size 参数、预设通道与 k 值）、`merge`（候选总数与预设策略）、`candidates`（前 N 个候选框与叠加图）、`overlay`（候选框位置）。 |
| Faster R-CNN | `preprocess`（张量、缩放尺寸、通道统计）、`backbone`（Layer1–4 特征统计）、`fpn`（P2–P6）、`rpn`（锚框数、提议数、目标性分数与提议叠加图）、`roi`（RoIAlign 池化形状与特征）、`cls`（80 类 Top 分数与过阈值数量）、`reg`（框偏移统计、`sample` 及对应的提议和类别 `sources`）、`nms`（`before` 为筛选后送入抑制的框数，`keptIndices` 为抑制保留索引，`after` 为最终框数）、`overlay`。 |
| YOLOv8n | `preprocess`（缩放比例、补边与输入图）、`backbone`（Conv/C2f/SPPF 阶段）、`topDown`、`bottomUp`、`heads`（P3/P4/P5 网格、分数与 DFL 框距离）、`nms`（解码前候选与最终框）、`overlay`。 |

图像字段均为无 data URL 前缀的 PNG Base64；特征热力图的长边为 112 像素，叠加图按最长边 960 像素缩放但保留原图尺寸与坐标。

错误响应格式为 `{"detail":"原因"}`：

| 状态码 | 原因 |
| --- | --- |
| 400 | 非支持的方法、参数不是对象或取值越界、`winStride` 未按 8 对齐、图像不是有效 JPEG/PNG。 |
| 413 | 图像或请求体超限，或长宽超过 4096 像素。 |
| 415 | 请求不是 `multipart/form-data`。 |
| 503 | 缺少检测依赖、OpenCV contrib、Ultralytics，或本地权重缺失、校验失败。 |
| 500 | 检测过程出现其他错误；设备兼容或显存错误会先尝试下一设备，全部失败才返回。 |

## 本地图像分割接口

### 查询方法与权重

`GET /api/segmentation/models` 在缺少深度依赖或权重时也返回 HTTP 200。

| 字段 | 内容 |
| --- | --- |
| `runtimeAvailable`、`availableDevices`、`preferredDevice` | PyTorch 分割依赖状态与按 CUDA、MPS、CPU 排序的设备。 |
| `mpsFallbackEnabled`、`modelDir` | MPS 隐式回退开关与权重目录。 |
| `methods[]` | 五项方法，含 `id`、`name`、`group`（`traditional`/`deep`）、`paradigm`、`family`、`labelSpace`、`parameterCount`、`stages`、`dependencyReady`、`availableDevices`、`weightReady`、`weightPath`、`weightFilename`、`weightSha256`、`defaultParams`、`supportedParams`。传统方法报告 CPU 可用，深度方法随 PyTorch 运行时。 |

`GET /api/segmentation/samples` 返回内置样例的 `filename`、`description`、`objects`、`source`、`license`、`author` 与可直接读取的 `url`；`GET /api/segmentation/samples/{filename}` 只提供清单中登记的文件。

### 执行分割

`POST /api/segmentation` 接收 `multipart/form-data`：单张 `image`（JPEG、PNG 或视频静态帧 PNG，最大 10 MiB、宽高各不超过 4096 像素）、`algorithm` 和 JSON 字符串 `params`。提交 `{}` 使用默认值。

| 方法 | 参数（范围，默认值） |
| --- | --- |
| `threshold` | `mode` 取 `fixed`/`otsu`/`adaptive`（`fixed`）；`threshold` 0–255（127）；`blockSize` 3–99 且为奇数（31）；`offsetC` 0–20（5）。非当前模式参数也须在范围内，切换模式只影响使用。 |
| `watershed` | `kernelSize` 3–15 且为奇数（3）；`dilateIterations` 1–5（2）；`seedRatio` 0.05–0.9（0.4） |
| `color_kmeans` | `clusters` 2–16 的整数（5），且不能超过像素总数 |
| `deeplabv3_resnet50` | 无参数，固定设置 |
| `lraspp_mobilenet_v3_large` | 无参数，固定设置 |

```sh
curl -fsS http://127.0.0.1:8000/api/segmentation \
  -F 'image=@samples/segmentation/coffee.png' \
  -F 'algorithm=threshold' \
  -F 'params={"mode":"otsu","threshold":127,"blockSize":31,"offsetC":5}'
```

所有方法共用的 HTTP 200 字段：

| 字段 | 内容 |
| --- | --- |
| `algorithm`、`name`、`family`、`group`、`paradigm`、`labelSpace` | 方法标识与分类；阈值方法为 `binary`，分水岭为 `watershed-regions`，颜色聚类为 `color-clusters`，语义模型为 `voc-21`。 |
| `backend`、`deviceFallback` | 实际执行设备；发生回退时为原因，否则为 `null`。 |
| `params`、`input` | 生效参数快照与解码后的 `width`、`height`。 |
| `classes[]` | 阈值的前景/背景、颜色聚类的簇、语义模型的 21 个类别，含 `index`、`label`、`labelZh`、`color`、`pixelCount`、`share`。分水岭不返回类别列表，以区域数表示。 |
| `foregroundShare`、`allBackground`、`message` | 前景占比、是否未分出前景及提示。 |
| `artifacts` | 按步骤标识组织的真实中间产物。 |
| `timingMs` | `decodeMs`、`preprocessMs`、`inferenceMs`、`postprocessMs`、`totalMs`。深度模型推理计时在前向计算前后同步设备，总耗时另含权重加载与预览绘制。 |

| 方法 | `artifacts` 键与内容 |
| --- | --- |
| 阈值分割 | `gray`（灰度图、256 级直方图、统计）、`source`（fixed 实际阈值；otsu 候选阈值与类间方差曲线、实际方差；adaptive 局部阈值图、窗口与均值范围、逐像素核对差异及原尺寸无损 `pixelDataBase64`，RGB 分别为灰度、局部均值和二值掩码，局部阈值为均值减 `offsetC`）、`mask`（二值掩码、前景占比、像素对照）、`result`（原图、掩码、叠加、前景/背景占比与像素对照）。 |
| 分水岭 | `gray`、`binary`（Otsu 阈值与前景占比）、`opened`（核大小）、`distance`（最大距离）、`seeds`（种子数与比例）、`background`（膨胀区域外的确定背景与膨胀次数）、`unknown`（未知带占比）、`markers`（调用前标记副本与数量）、`boundary`（边界叠加、生长后区域图、区域数、边界像素数）。 |
| 颜色 K-Means | `samples`（像素数、散点与簇中心）、`clusters`（簇内平方距离和、中心色与像素数、原尺寸索引图 `labelsBase64`、伪彩图 `pseudocolorBase64` 与对应 RGB 色标 `displayColor`）、`regions`（原图与重着色区域图）。 |
| 语义模型 | `preprocess`（张量、缩放尺寸、通道统计与网络输入图）、`backbone`（DeepLabV3 的 Layer1–4；LRASPP 的低层/高层）、`aspp`（五条并行分支，含 1×1、膨胀率 12/24/36、全局池化）或 `gate`/`highScores`/`lowScores`/`fusion`、`projection`/`logits`（21 类 Top 平均得分）、`semantic`（类别表、伪彩、叠加、边界、无损索引图、各类别透明掩码、占比与全背景提示）。 |

语义结果的 `semantic` 字段中，`indexMapBase64` 为原图尺寸的无损类别索引 PNG（0–20），`fullMaskBase64` 与 `classMasks` 为预览尺寸的 RGBA 伪彩/单类掩码，`previewWidth`、`previewHeight` 用于前端叠加。所有图像字段为无 data URL 前缀的 PNG Base64。

错误响应格式为 `{"detail":"原因"}`：

| 状态码 | 原因 |
| --- | --- |
| 400 | 方法不支持、参数不是对象或越界、窗口/核不是奇数、聚类数超过像素数、图像不是有效 JPEG/PNG。 |
| 413 | 图像或请求体超限，或宽高超过 4096 像素。语义模型将短边缩放至 520 后，长边不得超过 8192 像素。 |
| 415 | 请求不是 `multipart/form-data`。 |
| 503 | 缺少 PyTorch/torchvision 依赖，或本地权重缺失、校验失败。 |
| 500 | 其他分割错误；设备兼容或显存错误会先换下一设备，全部失败才返回。 |

### ViT-B/16 残差输入

开启特征采集时，`featureMaps.detailNodes` 仍返回原有 61 个输出摘要。可选的 `featureMaps.residualInputs` 包含 `tokens`（首块输入）及 `enc1_add1` 至 `enc12_add1`（每块第二次归一化前的输入）。`sequenceShape` 为含 CLS 的 [1,197,768]，`shape` 为预览使用的 [1,768,14,14]。缺少该字段的旧记录不能用投影或 LN2 输出代替。

## 本地实时人脸追踪接口

### 查询检测器、追踪器与演示视频

- `GET /api/tracking/models`：返回 `backend`（`"cpu"`）、`availableDevices`、`modelDir`、`detectors[]`（`yunet` / `haar`，含 `weightReady`、`supportsLandmarks`、`prepareCommand` 等）、`trackers[]`（`bytetrack` / `sort`）、`defaultParams` 与 `supportedParams`。即使 YuNet 权重缺失也返回 HTTP 200（`weightReady: false`），内置 Haar 级联始终就绪。
- `GET /api/tracking/samples`：返回 `backend/samples/tracking/manifest.json` 中登记的本地 MP4 示例列表（`filename`、`description`、`source`、`license`、`durationSec`、`url`）。
- `GET /api/tracking/samples/{filename}`：仅返回清单中登记的 MP4 视频文件（`video/mp4`）。

### 会话管理与逐帧检测追踪

- `POST /api/tracking/sessions`：接收可选 JSON 默认参数创建独立追踪会话（TTL 600 秒、最多保留 32 个并发会话），返回 `{"sessionId":"...","params":{...},"backend":"cpu"}`。
- `POST /api/tracking/sessions/{sessionId}/frame`：接收 `multipart/form-data` 中的单帧图像 `image`（JPEG/PNG）及可选 JSON 字符串 `params`，执行（或按 `detectInterval` 跳过检测并仅用 Kalman 预测）检测与多目标追踪。
- `POST /api/tracking/sessions/{sessionId}/reset`：清空指定会话中的 Kalman 状态与 Track ID 计数，帧索引归零（视频 `seeked` / `ended` / 切换输入源时调用）。
- `DELETE /api/tracking/sessions/{sessionId}`：释放会话资源并返回 `{"sessionId":"...","closed":true}`。

| 参数 | 范围（默认值） | 说明 |
| --- | --- | --- |
| `detector` | `yunet` / `haar`（`yunet`） | 人脸检测器选择 |
| `tracker` | `bytetrack` / `sort`（`bytetrack`） | 多目标关联策略 |
| `scoreThreshold` | `0.3`–`0.9`（`0.6`） | 高分检测框阈值 |
| `lowScoreThreshold` | `0.1`–`0.5`（`0.2`） | ByteTrack 低分框恢复阈值 |
| `iouThreshold` | `0.1`–`0.7`（`0.3`） | 匈牙利匹配最低 IoU 阈值 |
| `maxAge` | 整数 `5`–`60`（`20`） | 目标遮挡/丢失后保留预测的帧数 |
| `detectInterval` | 整数 `1`–`5`（`1`） | 检测执行间隔，中间帧仅作 Kalman 预测 |

`POST /api/tracking/sessions/{sessionId}/frame` 返回字段：`sessionId`、`frameIndex`、`imageSize`（`width`、`height`）、`detector`、`tracker`、`backend`、`predictedOnly`、`detectionCount`、`activeTrackCount`、`totalIds`、`tracks[]`（`trackId`、`box` `[x,y,w,h]`、`score`、`landmarks` 5 点或 `null`、`state` 为 `active`/`lost`、`age`、`hits`、`center`、`trail`）与 `timingMs`（`decodeMs`、`detectMs`、`trackMs`、`totalMs`）。

错误响应格式为 `{"detail":"原因"}`：

| 状态码 | 原因 |
| --- | --- |
| 400 | `params` 非对象、未知/越界参数或图像不是有效 JPEG/PNG。 |
| 404 | `sessionId` 不存在或已过期，或请求的样例视频不在清单中。 |
| 413 | 单帧大小或宽高超限。 |
| 415 | 请求不是 `multipart/form-data`。 |
| 503 | 所选 `yunet` 本地权重缺失或 SHA-256 校验失败。 |
