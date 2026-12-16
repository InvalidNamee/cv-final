import type { DataSchema } from '../../core/schema/data'
import type { ParameterSpec, Port } from '../../core/schema/pipeline'
import type { OperationCall } from '../../core/execution/contracts'
import type { DetectionArtifacts, DetectionResult, FeatureSummary } from '../../api/detection'
import { fetchCachedDetection, getCachedDetection } from '../../executors/backend/cache'
import { rgba } from '../opencv/schemas'
import { backendOperation, imageInput, port } from './operation'

export const detectionArtifactSchema: DataSchema = { type: 'detection-artifact' }
export const detectionOutputSchema: DataSchema = { type: 'detection-output' }

export const SLIDING_WINDOW = 'sliding_window_hog'
export const SELECTIVE_SEARCH = 'selective_search'
export const FASTER_RCNN = 'fasterrcnn_resnet50_fpn_v2'
export const YOLOV8N = 'yolov8n'

export const SLIDING_DEFAULTS = { scale: 1.05, winStride: 16, scoreThreshold: 0.5, nmsThreshold: 0.3 }
export const SELECTIVE_DEFAULTS = { strategy: 'fast', maxCandidates: 100 }
export const FASTER_DEFAULTS = { scoreThreshold: 0.5, nmsThreshold: 0.5, maxDetections: 20 }
export const YOLO_DEFAULTS = { scoreThreshold: 0.25, nmsThreshold: 0.5, maxDetections: 20 }

export const scaleControl: ParameterSpec = {
  id: 'scale', label: '金字塔缩放步长', type: 'number', default: 1.05,
  description: '逐层按该比例缩小图像；越小尺度覆盖越密、层数越多，1.05–2.0。',
  constraints: { min: 1.05, max: 2 }, control: { controlId: 'number' },
}

export const winStrideControl: ParameterSpec = {
  id: 'winStride', label: '窗口步幅（像素）', type: 'number', default: 16,
  description: '滑窗每次移动的像素数，需为 HOG 块步幅 8 的整数倍；步幅越小窗口越密、耗时越高。',
  constraints: { min: 8, max: 64 }, control: { controlId: 'number' },
}

export const hogScoreControl: ParameterSpec = {
  id: 'scoreThreshold', label: 'SVM 分数阈值', type: 'number', default: 0.5,
  description: '行人 SVM 判别分数 s = w·x + b 的保留阈值；低于该值的窗口不参与抑制与输出。',
  constraints: { min: -0.5, max: 1.5 }, control: { controlId: 'number' },
}

export const nmsControl: ParameterSpec = {
  id: 'nmsThreshold', label: '重叠抑制阈值（IoU）', type: 'number', default: 0.3,
  description: '两个框的交并比大于该阈值时只保留分数更高的框，取值 0.1–0.9。',
  constraints: { min: 0.1, max: 0.9 }, control: { controlId: 'number' },
}

export const strategyControl: ParameterSpec = {
  id: 'strategy', label: '候选搜索预设', type: 'select', default: 'fast',
  description: 'fast 使用 HSV 与 Lab 两组图像、3 组分割参数；quality 再增加灰度、H 通道与 RGB-I 并扩展到 5 组。',
  control: { controlId: 'select' }, constraints: { choices: ['fast', 'quality'] },
}

export const maxCandidatesControl: ParameterSpec = {
  id: 'maxCandidates', label: 'Top-N 候选框数', type: 'number', default: 100,
  description: '按库返回顺序只展示前 N 个候选框，不按置信度排序；取值 10–500。',
  constraints: { min: 10, max: 500 }, control: { controlId: 'number' },
}

export const deepScoreControl: ParameterSpec = {
  id: 'scoreThreshold', label: '分数阈值', type: 'number', default: 0.5,
  description: '保留类别分数不低于该值的检测框，取值 0.05–0.95。',
  constraints: { min: 0.05, max: 0.95 }, control: { controlId: 'number' },
}

export const yoloScoreControl: ParameterSpec = {
  ...deepScoreControl, default: 0.25,
  description: 'YOLOv8n 的 conf 阈值：低于该值的锚点不参与解码与抑制，取值 0.05–0.95。',
}

export const deepNmsControl: ParameterSpec = {
  id: 'nmsThreshold', label: '抑制阈值（IoU）', type: 'number', default: 0.5,
  description: '同类框交并比超过该值时抑制低分框，取值 0.1–0.95。',
  constraints: { min: 0.1, max: 0.95 }, control: { controlId: 'number' },
}

export const maxDetectionsControl: ParameterSpec = {
  id: 'maxDetections', label: '最大检测数', type: 'number', default: 20,
  description: '最终输出框的数量上限，取值 1–100。',
  constraints: { min: 1, max: 100 }, control: { controlId: 'number' },
}

export const slidingWindowParameters = [scaleControl, winStrideControl, hogScoreControl, nmsControl]
export const selectiveSearchParameters = [strategyControl, maxCandidatesControl]
export const fasterRcnnParameters = [deepScoreControl, deepNmsControl, maxDetectionsControl]
export const yolov8nParameters = [yoloScoreControl, deepNmsControl, maxDetectionsControl]

export const imagePort = port('input', '输入图像', rgba)
export const pyramidPort = port('pyramid', '尺度金字塔', detectionArtifactSchema)
export const windowsPort = port('windows', '滑窗采样', detectionArtifactSchema)
export const hogPort = port('hog', 'HOG 描述子', detectionArtifactSchema)
export const scoresPort = port('scores', 'SVM 判别分数', detectionArtifactSchema)
export const nmsPort = port('nms', '抑制前后对照', detectionArtifactSchema)
export const detectionsPort = port('detections', '行人检测框', detectionOutputSchema)
export const segmentationPort = port('segmentation', '初始过分割', detectionArtifactSchema)
export const mergePort = port('merge', '层次合并策略', detectionArtifactSchema)
export const candidatesPort = port('candidates', '候选框（非检测结果）', detectionOutputSchema)
export const preprocessPort = port('preprocess', '输入标准化', detectionArtifactSchema)
export const layerPorts = [1, 2, 3, 4].map(index => port('layer' + index, 'Layer' + index, detectionArtifactSchema))
export const fpnPort = port('fpn', 'FPN 多尺度特征', detectionArtifactSchema)
export const rpnPort = port('rpn', '区域提议', detectionArtifactSchema)
export const roiPort = port('roi', 'RoIAlign 对齐特征', detectionArtifactSchema)
export const clsPort = port('cls', '分类分支响应', detectionArtifactSchema)
export const regPort = port('reg', '框回归分支响应', detectionArtifactSchema)
export const backbonePort = port('backbone', 'SPPF · P5', detectionArtifactSchema)
export const y4 = port('y4', '骨干 P3', detectionArtifactSchema)
export const y6 = port('y6', '骨干 P4', detectionArtifactSchema)
export const y12 = port('y12', '上采样融合 P4', detectionArtifactSchema)
export const y15 = port('y15', '预测特征 P3', detectionArtifactSchema)
export const y18 = port('y18', '预测特征 P4', detectionArtifactSchema)
export const y21 = port('y21', '预测特征 P5', detectionArtifactSchema)
export const headsPort = port('heads', '三尺度预测头', detectionArtifactSchema)

export interface DetectionOutputPayload {
  kind: 'detections' | 'candidates'
  detections: DetectionResult['detections']
  detectionCount: number
  candidates: DetectionResult['candidates']
  overlay: DetectionResult['artifacts']['overlay']
  empty: boolean
  message: string | null
  backend: DetectionResult['backend']
  deviceFallback: string | null
  params: DetectionResult['params']
  timingMs: DetectionResult['timingMs']
  labelSpace: string
  imageBase64: string
}

export function detectionOutputPayload(result: DetectionResult): DetectionOutputPayload {
  return {
    kind: result.candidates ? 'candidates' : 'detections',
    detections: result.detections,
    detectionCount: result.detectionCount,
    candidates: result.candidates,
    overlay: result.artifacts.overlay,
    empty: result.empty,
    message: result.message,
    backend: result.backend,
    deviceFallback: result.deviceFallback,
    params: result.params,
    timingMs: result.timingMs,
    labelSpace: result.labelSpace,
    imageBase64: result.artifacts.overlay?.imageBase64 ?? '',
  }
}

function sessionKeyOf(metadata?: Readonly<Record<string, unknown>>): string {
  const key = metadata?.sessionKey
  if (typeof key !== 'string' || !key) throw new Error('缺少目标检测会话缓存，请重新运行')
  return key
}

function resultOf(metadata?: Readonly<Record<string, unknown>>): DetectionResult {
  return getCachedDetection(sessionKeyOf(metadata))
}

function artifactOf<K extends keyof DetectionArtifacts>(result: DetectionResult, key: K): NonNullable<DetectionArtifacts[K]> {
  const artifact = result.artifacts[key]
  if (!artifact) throw new Error('后端未返回 ' + key + ' 产物')
  return artifact as NonNullable<DetectionArtifacts[K]>
}

function paramsOf(call: OperationCall, defaults: Record<string, number | string>) {
  return Object.fromEntries(Object.keys(defaults).map(key => [key, call.parameters[key] ?? defaults[key]])) as typeof defaults
}

function featurePayload(kind: string, kindLabel: string, items: FeatureSummary[]) {
  return { kind, kindLabel, items, imageBase64: items[0]?.meanMapBase64 ?? '' }
}

function fetchEntry(algorithm: string, call: OperationCall, defaults: Record<string, number | string>) {
  const image = imageInput(call, imagePort.id)
  const params = paramsOf(call, defaults)
  return fetchCachedDetection(algorithm, image, params, call.signal)
}

const metadata = (key: string, result: DetectionResult) => ({ backend: result.backend, sessionKey: key }) as const

const slidingWindowOperations = [
  backendOperation({
    id: 'hog-pyramid', label: '尺度金字塔', inputs: [imagePort], outputs: [pyramidPort],
    parameters: slidingWindowParameters,
    presentation: {
      description: [
        '逐层等比缩小原图（长边超过 1600 像素时先缩到工作尺度），在每层用 64×128 的 HOG 行人窗口扫描。金字塔缩放步长 scale 决定相邻层的比例，也决定可覆盖的尺度数量；层数按窗口高度不小于 128 停止。',
        '窗口步幅 winStride 控制每层检测窗口的移动间隔，必须为 HOG 块步幅 8 的整数倍；分数阈值 scoreThreshold 与重叠抑制阈值 nmsThreshold 在此随图像一起提交给后端，供后续步骤使用。',
        '本步返回真实层数、每层尺寸与窗口数，并把各层坐标按实际缩放比例换算回原图。',
      ].join('\n'),
      formulas: [{ label: '金字塔尺度序列', latex: 's_k = s^{k},\\quad k = 0,1,\\dots,\\quad s>1' }],
      codeTemplates: [{
        label: 'cv.resize + 逐层 HOG 滑窗',
        language: 'python',
        source: `work = cv.resize(image, (round(w * k), round(h * k)))  # 长边不超过 1600
scale = 1.0
while round(h / scale) >= 128:
    level = cv.resize(work, (round(w / scale), round(h / scale)))
    points, scores = hog.detect(level, winStride=(winStride, winStride), padding=(8, 8))
    scale *= scale_step`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(SLIDING_WINDOW, call, SLIDING_DEFAULTS)
    const pyramid = artifactOf(result, 'pyramid')
    return {
      [pyramidPort.id]: { schema: detectionArtifactSchema, value: { kind: 'pyramid', ...pyramid }, metadata: metadata(key, result) },
    }
  }),

  backendOperation({
    id: 'hog-windows', label: '滑窗采样', inputs: [pyramidPort], outputs: [windowsPort],
    presentation: {
      description: [
        '在每一层上按窗口步幅 winStride 生成候选窗口，并把所有层级的窗口统一映射回原图坐标。窗口步幅越小，密集重叠窗口越多，漏检风险降低但计算量增大。',
        '图中显示实际采样到的前若干窗口；数量统计包含全部层级，是抑制前的候选窗口总数。',
      ].join('\n'),
      formulas: [{ label: '滑窗位置', latex: 'x_i = i\\cdot s,\\quad y_j = j\\cdot s' }],
      codeTemplates: [{
        label: '窗口坐标映射',
        language: 'python',
        source: `for x, y in points:
    box = (x * level_scale, y * level_scale, 64 * level_scale, 128 * level_scale)
    windows.append(clip_to_image(box, image.shape))`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[pyramidPort.id])
    const result = resultOf(source.metadata)
    const windows = artifactOf(result, 'windows')
    return {
      [windowsPort.id]: { schema: detectionArtifactSchema, value: { kind: 'windows', ...windows }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'hog-descriptor', label: 'HOG 方向特征', inputs: [windowsPort], outputs: [hogPort],
    presentation: {
      description: [
        '对分数最高的代表窗口按 HOG 描述子计算：8×8 像素元胞、16×16 像素块、块步幅 8，每块 4 个元胞各统计 9 个方向区间，64×128 窗口共得到 3780 维特征。',
        '窗口预览叠加元胞（细线）与块（粗线）网格；方向直方图把各块的 9 维方向能量归一化汇总，用于解释 w·x+b 中 x 的实际含义。',
      ].join('\n'),
      formulas: [{ label: 'HOG 特征维度', latex: 'D = 15 \\times 7 \\times 4 \\times 9 = 3780' }],
      codeTemplates: [{
        label: 'HOGDescriptor.compute',
        language: 'python',
        source: `descriptor = hog.compute(window).ravel()  # (3780,)
    orientation = descriptor.reshape(-1, 4, 9).sum(axis=(0, 1))`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[windowsPort.id])
    const result = resultOf(source.metadata)
    const hog = artifactOf(result, 'hog')
    return {
      [hogPort.id]: { schema: detectionArtifactSchema, value: { kind: 'hog', ...hog }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'hog-svm', label: 'SVM 评分', inputs: [hogPort], outputs: [scoresPort],
    presentation: {
      description: [
        '默认行人检测器是线性 SVM：对每个窗口计算判别分数 s = w·x + b，x 为 3780 维 HOG 描述子。分数阈值 scoreThreshold 决定哪些窗口进入抑制阶段。',
        '分数分布与 Top 分数来自本图全部滑窗，负值表示更像背景；行人不分数概率，界面统一标作判别分数。',
      ].join('\n'),
      formulas: [{ label: '线性判别函数', latex: 's = \\mathbf{w}^{\\top}\\mathbf{x} + b' }],
      codeTemplates: [{
        label: 'HOGDescriptor + 默认行人 SVM',
        language: 'python',
        source: `hog = cv.HOGDescriptor()
    hog.setSVMDetector(cv.HOGDescriptor_getDefaultPeopleDetector())
    candidates = [(box, score) for box, score in windows if score >= score_threshold]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[hogPort.id])
    const result = resultOf(source.metadata)
    const scores = artifactOf(result, 'scores')
    return {
      [scoresPort.id]: { schema: detectionArtifactSchema, value: { kind: 'scores', ...scores }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'hog-nms', label: '重叠框抑制', inputs: [scoresPort], outputs: [nmsPort],
    presentation: {
      description: [
        '对超过分数阈值的候选窗口执行非极大值抑制：按分数排序，依次保留框并抑制与它交并比大于 nmsThreshold 的框。重叠抑制阈值越小，保留框越少。',
        '对照图给出抑制前后的框数与叠加结果；抑制只合并重叠窗口，不改变保留框的判别分数。',
      ].join('\n'),
      formulas: [{ label: '交并比', latex: '\\mathrm{IoU}(A,B) = \\frac{|A\\cap B|}{|A\\cup B|}' }],
      codeTemplates: [{
        label: 'cv.dnn.NMSBoxes',
        language: 'python',
        source: `keep = cv.dnn.NMSBoxes(boxes_xywh, scores, score_threshold, nms_threshold)
    detections = [candidates[i] for i in keep]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[scoresPort.id])
    const result = resultOf(source.metadata)
    const nms = artifactOf(result, 'nms')
    return {
      [nmsPort.id]: {
        schema: detectionArtifactSchema,
        value: { kind: 'nms', ...nms, imageBase64: nms.afterImageBase64 },
        metadata: source.metadata,
      },
    }
  }),

  backendOperation({
    id: 'hog-detect', label: '行人检测框', inputs: [nmsPort], outputs: [detectionsPort],
    presentation: {
      description: [
        '输出原图坐标下的行人框、判别分数与计数。结果为空时清空旧框并说明未检出原因。',
        '主卡片下方堆叠分数明细与运行信息；同一张图的模型结果可在页面对照区比较。',
      ].join('\n'),
      codeTemplates: [{
        label: '最终结果',
        language: 'python',
        source: `detections = [{"box": xyxy, "label": "person", "score": score}]
    empty = len(detections) == 0`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[nmsPort.id])
    const result = resultOf(source.metadata)
    return {
      [detectionsPort.id]: { schema: detectionOutputSchema, value: detectionOutputPayload(result), metadata: source.metadata },
    }
  }),
]

const selectiveSearchOperations = [
  backendOperation({
    id: 'ss-segment', label: '初始过分割', inputs: [imagePort], outputs: [segmentationPort],
    parameters: selectiveSearchParameters,
    presentation: {
      description: [
        '按当前预设复现第一路颜色空间与图分割参数：HSV 图像经 GraphSegmentation（sigma=0.8、k=150、min_size=100）得到初始超像素分区。σ 控制高斯平滑，相邻像素的颜色差异是边权。按边权从小到大合并，区域最小生成树的最大边权 Int 与区域大小共同决定阈值。小于 min_size 的区域另行合并。候选搜索预设 strategy 决定后续额外的颜色空间与分割参数组数。',
        'Top-N 候选框数 maxCandidates 在此提交，用于限制最终展示的候选框数量；切换 fast 或 quality 会改变初始分支之外的图像通道与 k 值集合。',
        '分区预览为真实标签图，白色为区域边界。',
      ].join('\n'),
      formulas: [{
        label: '相邻区域合并条件',
        latex: 'w(u,v) \\le \\min\\left(\\mathrm{Int}(A)+\\frac{k}{|A|},\\mathrm{Int}(B)+\\frac{k}{|B|}\\right)',
      }],
      codeTemplates: [{
        label: 'createGraphSegmentation',
        language: 'python',
        source: `hsv = cv.cvtColor(image, cv.COLOR_BGR2HSV)
gs = cv.ximgproc.segmentation.createGraphSegmentation(sigma=0.8, k=150, min_size=100)
labels = gs.processImage(hsv)
regions = int(labels.max()) + 1`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(SELECTIVE_SEARCH, call, SELECTIVE_DEFAULTS)
    const segmentation = artifactOf(result, 'segmentation')
    return {
      [segmentationPort.id]: {
        schema: detectionArtifactSchema,
        value: { kind: 'segmentation', ...segmentation },
        metadata: metadata(key, result),
      },
    }
  }),

  backendOperation({
    id: 'ss-merge', label: '层次合并策略', inputs: [segmentationPort], outputs: [mergePort],
    presentation: {
      description: [
        '选择性搜索在初始分区上按颜色、纹理、尺寸和填充相似度迭代合并相邻区域；OpenCV 只返回合并后的候选框，不暴露中间合并顺序，因此该步骤用预设参数和方法示意说明，并给出实际候选总数。',
        'fast 组合 HSV 与 Lab 两组图像、k 为 150/300/450 的三组分割；quality 再加灰度和 H 通道、RGB-I 图像以及 600/750 两组 k 值。',
      ].join('\n'),
      formulas: [{
        label: '区域相似度组合',
        latex: 's_{ij} = w_c s^{color}_{ij} + w_t s^{texture}_{ij} + w_s s^{size}_{ij} + w_f s^{fill}_{ij}',
      }],
      codeTemplates: [{
        label: 'switchToSelectiveSearchFast / Quality',
        language: 'python',
        source: `ss = cv.ximgproc.segmentation.createSelectiveSearchSegmentation()
    ss.setBaseImage(image)
    ss.switchToSelectiveSearchFast()   # 或 switchToSelectiveSearchQuality()
    rects = ss.process()               # 合并后的候选框`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[segmentationPort.id])
    const result = resultOf(source.metadata)
    const merge = artifactOf(result, 'merge')
    return {
      [mergePort.id]: { schema: detectionArtifactSchema, value: { kind: 'merge', ...merge }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ss-topn', label: 'Top-N 候选框', inputs: [mergePort], outputs: [candidatesPort],
    presentation: {
      description: [
        '按库返回顺序截取前 maxCandidates 个候选框，并显示候选总数与展示数。候选区域只是可能的物体位置，没有预测类别或置信度，不计入检测结果。',
        'Top-N 只控制展示数量，不改变库返回的候选集合顺序。',
      ].join('\n'),
      codeTemplates: [{
        label: '截取前 N 个候选框',
        language: 'python',
        source: `rects = ss.process()
    shown = rects[:max_candidates]
    candidate_total, candidate_shown = len(rects), len(shown)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[mergePort.id])
    const result = resultOf(source.metadata)
    return {
      [candidatesPort.id]: { schema: detectionOutputSchema, value: detectionOutputPayload(result), metadata: source.metadata },
    }
  }),
]

function fasterRcnnOperations() {
  const artifacts = (metadataValue?: Readonly<Record<string, unknown>>) => {
    const result = resultOf(metadataValue)
    return { result, artifacts: result.artifacts }
  }
  return [
    backendOperation({
      id: 'fr-preprocess', label: '输入标准化', inputs: [imagePort], outputs: [preprocessPort],
      parameters: fasterRcnnParameters,
      presentation: {
        description: [
          '把 BGR 图像转为 RGB 并缩放到 [0, 1]，再由模型内置变换把短边缩放到 800、长边不超过 1333，并按 ImageNet 均值与标准差归一化。分数阈值 scoreThreshold、抑制阈值 nmsThreshold 与最大检测数 maxDetections 绑定到最终 RoI 头，分别控制框的保留、同类抑制与数量上限。',
          '统计表给出归一化后的通道分布与真实缩放后张量尺寸。',
        ].join('\n'),
        formulas: [{ label: '归一化', latex: 'x_c^{\\mathrm{norm}} = \\frac{x_c/255 - \\mu_c}{\\sigma_c}' }],
        codeTemplates: [{
          label: 'Faster R-CNN 输入变换',
          language: 'python',
          source: `model.roi_heads.score_thresh = score_threshold
model.roi_heads.nms_thresh = nms_threshold
model.roi_heads.detections_per_img = max_detections
tensor = weights.transforms()(image)  # RGB, float32
original_size = tensor.shape[-2:]
images, _ = model.transform([tensor])`,
        }],
      },
    }, async call => {
      const { key, result } = await fetchEntry(FASTER_RCNN, call, FASTER_DEFAULTS)
      const preprocess = artifactOf(result, 'preprocess')
      return {
        [preprocessPort.id]: {
          schema: detectionArtifactSchema,
          value: { kind: 'preprocess', ...preprocess },
          metadata: metadata(key, result),
        },
      }
    }),

    backendOperation({
      id: 'fr-backbone', label: '残差骨干', inputs: [preprocessPort], outputs: layerPorts,
      presentation: {
        description: [
          'ResNet-50 残差骨干依次输出 Layer1–Layer4 四个阶段特征，通道数 256/512/1024/2048、步长 4/8/16/32。每个 Bottleneck 通过跳跃连接把输入与残差 F(x) 相加，并由 torchvision 的 ResNet-50 FPN V2 权重给出真实卷积结果。',
          '每个阶段显示均值热力图为该层真实响应的空间分布，通道统计用于对照不同深度的特征尺度。',
        ].join('\n'),
        formulas: [{ label: '残差连接', latex: 'y = \\mathrm{ReLU}(\\mathcal{F}(x) + x)' }],
        codeTemplates: [{
          label: 'ResNet-50 四个阶段',
          language: 'python',
          source: `stages = model.backbone.body(images.tensors)
C2, C3, C4, C5 = stages.values()`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[preprocessPort.id])
      const { result } = artifacts(source.metadata)
      const backbone = artifactOf(result, 'backbone')
      return Object.fromEntries(layerPorts.map((port, index) => {
        const stage = backbone.stages.find(item => item.id === 'layer' + (index + 1))
        if (!stage) throw new Error('后端未返回残差阶段 layer' + (index + 1))
        return [port.id, {
          schema: detectionArtifactSchema,
          value: { kind: 'features', kindLabel: '残差阶段', items: [stage], imageBase64: stage.meanMapBase64 },
          metadata: source.metadata,
        }]
      }))
    }),

    backendOperation({
      id: 'fr-fpn', label: 'FPN 多尺度融合', inputs: layerPorts, outputs: [fpnPort],
      presentation: {
        description: [
          'C2–C5 分别通过横向 1×1 卷积投影到 256 通道。从 C5 开始，将上一级融合特征上采样到当前层尺寸并与横向投影相加。各层经 3×3 卷积生成 P2–P5，P5 最大池化生成 P6。RPN 使用 P2–P6，RoIAlign 使用 P2–P5。',
          '图下按尺度堆叠展示各层真实特征的均值响应，可对照小目标（P2）与大目标（P5/P6）的空间分辨率。',
        ].join('\n'),
        formulas: [
          { label: '横向连接与融合', latex: 'M_5=\\mathrm{Conv}_{1\\times1}(C_5),\\quad M_l=\\mathrm{Conv}_{1\\times1}(C_l)+\\mathrm{Up}(M_{l+1}),\\quad l=4,3,2' },
          { label: '金字塔输出', latex: 'P_l=\\mathrm{Conv}_{3\\times3}(M_l),\\quad P_6=\\mathrm{MaxPool}(P_5)' },
        ],
        codeTemplates: [{
          label: 'FPN 输出',
          language: 'python',
          source: `features = model.backbone.fpn(stages)  # C2–C5 → P2–P6`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[layerPorts[0].id])
      const { result } = artifacts(source.metadata)
      const fpn = artifactOf(result, 'fpn')
      return {
        [fpnPort.id]: {
          schema: detectionArtifactSchema,
          value: featurePayload('features', 'FPN 多尺度特征', fpn.levels),
          metadata: source.metadata,
        },
      }
    }),

    backendOperation({
      id: 'fr-rpn', label: 'RPN 区域提议', inputs: [fpnPort], outputs: [rpnPort],
      presentation: {
        description: [
          'RPN 在 P2–P6 每个位置铺设 3 种长宽比的锚框，为锚框预测目标性分数与位置偏移，经内部筛选与 NMS 后每张图保留约 1000 个区域提议。',
          '该步骤展示真实锚框总数、RPN 内部阈值与筛选前跨尺度锚框的最高目标概率，并叠加前若干个区域提议框。最终检测框由其后的 RoI 头决定，与提议框分开显示。',
        ].join('\n'),
        formulas: [{ label: '锚框偏移', latex: 't_x = (x - x_a)/w_a,\\quad t_w = \\log(w/w_a)' }],
        codeTemplates: [{
          label: 'RPN 提议',
          language: 'python',
          source: `proposals, _ = model.rpn(images, features)
boxes = resize_boxes(proposals[0], images.image_sizes[0], original_size)`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[fpnPort.id])
      const { result } = artifacts(source.metadata)
      const rpn = artifactOf(result, 'rpn')
      return {
        [rpnPort.id]: { schema: detectionArtifactSchema, value: { kind: 'rpn', ...rpn }, metadata: source.metadata },
      }
    }),

    backendOperation({
      id: 'fr-roi', label: 'RoIAlign 对齐', inputs: [fpnPort, rpnPort], outputs: [roiPort],
      presentation: {
        description: [
          '依据 RPN 提议框的面积从 FPN 的 P2–P5 选层，在模型坐标上执行 7×7 的双线性 RoIAlign，得到固定大小 256×7×7 的区域特征；不同大小的目标因此可以送入同一套分类与回归头。',
          '统计与热力图为真实对齐后的区域特征，双头共享的全连接特征随后进入分类和框回归两个分支。',
        ].join('\n'),
        formulas: [{ label: 'RoIAlign 双线性采样', latex: 'f(x,y) = \\sum_{i,j} f(x_i,y_j)\\,\\max(0, 1-|x-x_i|)\\max(0, 1-|y-y_j|)' }],
        codeTemplates: [{
          label: 'MultiScaleRoIAlign',
          language: 'python',
          source: `pooled = model.roi_heads.box_roi_pool(features, proposals, images.image_sizes)
# (N, 256, 7, 7)
head = model.roi_heads.box_head(pooled)  # (N, 1024)`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[rpnPort.id])
      const { result } = artifacts(source.metadata)
      const roi = artifactOf(result, 'roi')
      return {
        [roiPort.id]: {
          schema: detectionArtifactSchema,
          value: { kind: 'roi', ...roi, imageBase64: roi.summary.meanMapBase64 },
          metadata: source.metadata,
        },
      }
    }),

    backendOperation({
      id: 'fr-heads', label: '分类与框回归双头', inputs: [roiPort], outputs: [clsPort, regPort],
      presentation: {
        description: [
          '两个分支共享 1024 维全连接特征：分类头对包含背景和占位列的全部 91 个 logits 做 Softmax，再取 80 个有效前景类别的概率，框回归头输出每个类别的 (dx, dy, dw, dh) 偏移以修正区域提议。',
          '分类分支列出真实提案的 Top 类别分数与过阈值数量；回归分支给出偏移统计与样例。分数阈值 scoreThreshold 只保留严格高于阈值的分类分数，最大检测数 maxDetections 与抑制阈值 nmsThreshold 在下一阶段生效。',
        ].join('\n'),
        formulas: [
          { label: '分类分数', latex: 'p_c = \\mathrm{softmax}(z)_c = \\frac{e^{z_c}}{\\sum_j e^{z_j}}' },
          { label: '框回归', latex: '(x,y,w,h) = \\mathrm{decode}(t_x,t_y,t_w,t_h;\\, \\text{proposal})' },
        ],
        codeTemplates: [{
          label: 'Faster R-CNN 双头',
          language: 'python',
          source: `logits, deltas = model.roi_heads.box_predictor(head)
valid = [i for i, name in enumerate(weights.meta["categories"])
         if name not in ("__background__", "N/A")]
scores = logits.softmax(dim=-1)[:, valid]
offsets = deltas.reshape(len(logits), 91, 4)[:, valid]`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[roiPort.id])
      const { result } = artifacts(source.metadata)
      const cls = artifactOf(result, 'cls')
      const reg = artifactOf(result, 'reg')
      return {
        [clsPort.id]: { schema: detectionArtifactSchema, value: { kind: 'classification', ...cls }, metadata: source.metadata },
        [regPort.id]: { schema: detectionArtifactSchema, value: { kind: 'regression', ...reg }, metadata: source.metadata },
      }
    }),

    backendOperation({
      id: 'fr-nms', label: '解码与分类别抑制', inputs: [rpnPort, clsPort, regPort], outputs: [nmsPort],
      presentation: {
        description: [
          '将回归偏移应用到对应的 RPN 提议框，解码后按类别执行非极大值抑制：先按分数阈值 scoreThreshold 过滤，再按 nmsThreshold 抑制同类重叠框，最后按 maxDetections 截断。',
          '左图展示解码、裁界、移除背景和低分及过小框后的候选（最多 24 个），计数覆盖全部候选。右图展示抑制和数量截断后的最终框。',
        ].join('\n'),
        formulas: [{ label: '分类别 NMS', latex: '\\text{keep} = \\mathrm{NMS}\\{(b_i, p_i)\\},\\quad \\mathrm{IoU}(b_i,b_j) \\le \\tau' }],
        codeTemplates: [{
          label: 'postprocess_detections',
          language: 'python',
          source: `boxes, scores, labels = model.roi_heads.postprocess_detections(
    logits, deltas, proposals, images.image_sizes
)`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[clsPort.id])
      const { result } = artifacts(source.metadata)
      const nms = artifactOf(result, 'nms')
      return {
        [nmsPort.id]: {
          schema: detectionArtifactSchema,
          value: { kind: 'nms', ...nms, imageBase64: nms.afterImageBase64 },
          metadata: source.metadata,
        },
      }
    }),

    backendOperation({
      id: 'fr-detect', label: '检测框', inputs: [nmsPort], outputs: [detectionsPort],
      presentation: {
        description: '输出原图中的最终框、COCO 中英类别、置信度与计数；未检出时保留原图并显示零计数。',
        codeTemplates: [{
          label: '最终检测结果',
          language: 'python',
          source: `result = {"boxes": boxes, "labels": labels, "scores": scores}
    empty = len(boxes) == 0`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[nmsPort.id])
      const result = resultOf(source.metadata)
      return {
        [detectionsPort.id]: { schema: detectionOutputSchema, value: detectionOutputPayload(result), metadata: source.metadata },
      }
    }),
  ]
}

function yoloFeature(stages: FeatureSummary[], index: number) {
  const feature = stages.find(item => item.id === 'yolo-layer-' + index)
  if (!feature) throw new Error('后端未返回 YOLO 第 ' + index + ' 层特征')
  return featurePayload('features', feature.label, [feature])
}

function yoloFusion(id: string, inputs: [Port, Port], output: Port, index: number, skip: number) {
  const up = index === 12 || index === 15
  const resize = up ? '上采样' : '步长 2 卷积下采样'
  const layer = index - 2
  return backendOperation({
    id, label: output.name, inputs, outputs: [output],
    presentation: {
      description: inputs[0].name + ' 经' + resize + '后，与同分辨率的' + inputs[1].name
        + ' 沿通道拼接。第 ' + index + ' 层 C2f 融合两路信息，输出' + output.name + '。',
      formulas: [{
        label: '尺度对齐与通道拼接',
        latex: 'F_{' + index + '}=\\mathrm{C2f}([\\mathrm{' + (up ? 'Up' : 'Down') + '}(F_{'
          + (layer - 1) + '}), F_{' + skip + '}])',
      }],
      codeTemplates: [{
        label: 'YOLOv8n 第 ' + layer + '–' + index + ' 层', language: 'python',
        source: `x = net.model[${layer}](features[${layer - 1}])
joined = net.model[${index - 1}]([x, features[${skip}]])
features[${index}] = net.model[${index}](joined)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[inputs[0].id])
    const features = artifactOf(resultOf(source.metadata), up ? 'topDown' : 'bottomUp')
    return {
      [output.id]: { schema: detectionArtifactSchema, value: yoloFeature(features.stages, index), metadata: source.metadata },
    }
  })
}

function yolov8nOperations() {
  return [
    backendOperation({
      id: 'yolo-preprocess', label: '等比缩放补边', inputs: [imagePort], outputs: [preprocessPort],
      parameters: yolov8nParameters,
      presentation: {
        description: [
          '把原图等比缩小或放大到长边贴合 640×640，再用 114 灰边居中补齐，保持目标形状不变形。分数阈值 scoreThreshold 映射为 conf，抑制阈值 nmsThreshold 映射为 iou，最大检测数 maxDetections 映射为 max_det。',
          '该步骤显示真实缩放比例、左右与上下补边像素和送入网络的补边图。',
        ].join('\n'),
        formulas: [{ label: '等比例补边', latex: 'r = \\min(640/h, 640/w),\\quad \\text{pad} = (640 - r\\cdot w)/2' }],
        codeTemplates: [{
          label: 'LetterBox(640)',
          language: 'python',
          source: `padded = LetterBox((640, 640), auto=False)(image=image)
    tensor = torch.from_numpy(padded[:, :, ::-1]).float().permute(2, 0, 1) / 255`,
        }],
      },
    }, async call => {
      const { key, result } = await fetchEntry(YOLOV8N, call, YOLO_DEFAULTS)
      const preprocess = artifactOf(result, 'preprocess')
      return {
        [preprocessPort.id]: {
          schema: detectionArtifactSchema,
          value: { kind: 'preprocess', ...preprocess },
          metadata: metadata(key, result),
        },
      }
    }),

    backendOperation({
      id: 'yolo-backbone', label: 'C2f 与 SPPF 骨干', inputs: [preprocessPort], outputs: [y4, y6, backbonePort],
      presentation: {
        description: [
          'YOLOv8n 骨干由步长 2 卷积逐级下采样，并用 C2f 瓶颈模块重复提取特征；末段 SPPF 通过 5×5/9×9/13×13 最大池化串联融合不同感受野。',
          '骨干第 4、6 层提供跳连，第 9 层 SPPF 同时参与上下行融合。',
        ].join('\n'),
        formulas: [{ label: 'SPPF 串联池化', latex: 'y = \\mathrm{Conv}([x, \\mathrm{MaxPool}(x), \\mathrm{MaxPool}^2(x), \\mathrm{MaxPool}^3(x)])' }],
        codeTemplates: [{
          label: 'YOLOv8n 骨干',
          language: 'python',
          source: `net = YOLO("yolov8n.pt").model.float().eval()
    predictions = net(letterboxed_tensor)  # 骨干输出被 neck 与 Detect 头使用`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[preprocessPort.id])
      const result = resultOf(source.metadata)
      const backbone = artifactOf(result, 'backbone')
      const feature = (index: number) => ({
        schema: detectionArtifactSchema, value: yoloFeature(backbone.stages, index), metadata: source.metadata,
      })
      return {
        [y4.id]: feature(4),
        [y6.id]: feature(6),
        [backbonePort.id]: {
          schema: detectionArtifactSchema,
          value: featurePayload('features', 'SPPF 与骨干响应', [
            ...yoloFeature(backbone.stages, 9).items,
            ...backbone.stages.filter(item => item.id !== 'yolo-layer-9'),
          ]),
          metadata: source.metadata,
        },
      }
    }),

    yoloFusion('yolo-topdown', [backbonePort, y6], y12, 12, 6),
    yoloFusion('yolo-p3', [y12, y4], y15, 15, 4),
    yoloFusion('yolo-bottomup', [y15, y12], y18, 18, 12),
    yoloFusion('yolo-p5', [y18, backbonePort], y21, 21, 9),

    backendOperation({
      id: 'yolo-heads', label: '三尺度预测头', inputs: [y15, y18, y21], outputs: [headsPort],
      presentation: {
        description: [
          '检测头在 P3（步长 8，80×80）、P4（步长 16，40×40）、P5（步长 32，20×20）三个尺度上分别输出 80 类分数与 4 边框距离。第 15、18、21 层分别提供三个尺度的输入，高分辨率网格有利于定位小目标。',
          '表格给出每个尺度的真实网格、锚点数、最高类别分数与过阈值数量；框距离为 DFL 距离分布的期望值（以步长为单位）。分数阈值 scoreThreshold 决定过阈值统计与最终框。',
        ].join('\n'),
        formulas: [
          { label: '类别分数', latex: 'p = \\sigma(z)' },
          { label: 'DFL 距离解码', latex: 'd = \\sum_{k=0}^{15} p_k \\cdot k' },
        ],
        codeTemplates: [{
          label: '三尺度分类与回归响应',
          language: 'python',
          source: `inputs = [features[i] for i in (15, 18, 21)]
cls = [detect.cv3[i](x).sigmoid() for i, x in enumerate(inputs)]
box = [detect.cv2[i](x) for i, x in enumerate(inputs)]  # 4 × 16 距离分布`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[y15.id])
      const result = resultOf(source.metadata)
      const heads = artifactOf(result, 'heads')
      return {
        [headsPort.id]: { schema: detectionArtifactSchema, value: { kind: 'heads', ...heads }, metadata: source.metadata },
      }
    }),

    backendOperation({
      id: 'yolo-nms', label: '解码与抑制', inputs: [headsPort], outputs: [nmsPort],
      presentation: {
        description: [
          '把三尺度输出拼成 (84, 8400) 预测，类别分数取最大后按分数阈值过滤，再把 xywh 转为 xyxy 并执行 NMS；最后按比例去补边映射回原图坐标。',
          '抑制阈值 nmsThreshold（iou）控制重叠框合并程度，最大检测数 maxDetections（max_det）截断最终数量。',
        ].join('\n'),
        formulas: [{ label: '去补边还原', latex: 'x_{orig} = \\frac{x_{pad} - \\text{pad}_x}{r}' }],
        codeTemplates: [{
          label: 'non_max_suppression + scale_boxes',
          language: 'python',
          source: `det = non_max_suppression(preds, conf, iou, max_det=max_det)[0]
    boxes = scale_boxes((640, 640), det[:, :4], image.shape[:2])`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[headsPort.id])
      const result = resultOf(source.metadata)
      const nms = artifactOf(result, 'nms')
      return {
        [nmsPort.id]: {
          schema: detectionArtifactSchema,
          value: { kind: 'nms', ...nms, imageBase64: nms.afterImageBase64 },
          metadata: source.metadata,
        },
      }
    }),

    backendOperation({
      id: 'yolo-detect', label: '检测框', inputs: [nmsPort], outputs: [detectionsPort],
      presentation: {
        description: '输出原图的框、中英文类别、置信度与计数；未检出时保留原图、清空旧框并显示零计数提示。',
        codeTemplates: [{
          label: '最终检测结果',
          language: 'python',
          source: `detections = [{"box": xyxy, "label": names[cls], "score": score}]
    empty = len(detections) == 0`,
        }],
      },
    }, call => {
      const source = call.read(call.inputs[nmsPort.id])
      const result = resultOf(source.metadata)
      return {
        [detectionsPort.id]: { schema: detectionOutputSchema, value: detectionOutputPayload(result), metadata: source.metadata },
      }
    }),
  ]
}

export const detectionOperations = [
  ...slidingWindowOperations,
  ...selectiveSearchOperations,
  ...fasterRcnnOperations(),
  ...yolov8nOperations(),
]

