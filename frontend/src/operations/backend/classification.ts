import type { ClassificationParams, ClassificationResult, GradCam } from '../../api/classification'
import type { DataSchema } from '../../core/schema/data'
import type { ParameterSpec } from '../../core/schema/pipeline'
import { fetchCachedClassify, getCachedClassify } from '../../executors/backend/cache'
import { rgba } from '../opencv/schemas'
import { backendOperation, encodedImage, imageInput, png, port } from './operation'

export const predictionsSchema: DataSchema = { type: 'classification-predictions' }
export const preprocessingSchema: DataSchema = { type: 'classification-preprocess' }
export const featureMapSchema: DataSchema = { type: 'classification-feature-map' }
export const globalFeatureSchema: DataSchema = { type: 'classification-global-feature' }
export const gradCamSchema: DataSchema = { type: 'classification-gradcam' }
export const traditionalHistogramSchema: DataSchema = { type: 'classification-traditional-hist' }
export const traditionalDecisionSchema: DataSchema = { type: 'classification-traditional-decision' }

export interface SkippedArtifact {
  skipped: true
  reason: string
}

export interface TraditionalHistogramArtifact {
  histograms: Record<string, number[]>
  keypointCount?: number
  summary?: { mean: number; l2Norm: number }
  imageBase64?: string
  imageLabel?: string
}

export interface TraditionalDecisionArtifact {
  decisionScores: NonNullable<ClassificationResult['traditionalArtifacts']>['decisionScores']
  decisionPath: NonNullable<ClassificationResult['traditionalArtifacts']>['decisionPath']
}

export type ClassificationPredictions = Pick<ClassificationResult,
  'backend' | 'deviceFallback' | 'timingMs' | 'labelSpace' | 'predictions' | 'params'> & {
  gradCam?: GradCam | SkippedArtifact | null
  decisionScores?: NonNullable<ClassificationResult['traditionalArtifacts']>['decisionScores']
  decisionPath?: NonNullable<ClassificationResult['traditionalArtifacts']>['decisionPath']
}

export const topKControl: ParameterSpec = {
  id: 'topK',
  label: '候选类别数',
  description: '设置 Softmax 概率排行展示前 K 个最可能的候选类别（1–10），仅控制展示数量，不改变模型前向推理。',
  type: 'number',
  default: 5,
  constraints: { integer: true, min: 1, max: 10 },
  control: { controlId: 'number' },
}

export const includeFeatureMapsControl: ParameterSpec = {
  id: 'includeFeatureMaps',
  label: '生成特征图',
  type: 'boolean',
  default: true,
  control: { controlId: 'boolean' },
}

export const includeGradCamControl: ParameterSpec = {
  id: 'includeGradCam',
  label: '生成 Grad-CAM',
  type: 'boolean',
  default: true,
  control: { controlId: 'boolean' },
}

export const targetClassControl: ParameterSpec = {
  id: 'targetClassIndex',
  label: 'Grad-CAM 目标类别',
  description: '指定 Grad-CAM 热力图要解释的目标类别：−1 自动采用概率最高的首选类；也可填 0–999 类别号或点击预测候选行，对比不同类别的关注区域。',
  type: 'number',
  default: -1,
  constraints: { integer: true, min: -1, max: 999 },
  control: { controlId: 'number', options: { mode: 'input' } },
}

const modelIdParam: ParameterSpec = {
  id: 'modelId',
  label: '模型标识',
  type: 'string',
  default: 'resnet18',
}

const detailKeyParam: ParameterSpec = {
  id: 'detailKey',
  label: '微结构键',
  type: 'string',
  default: '',
}

export interface DeepModelSpec {
  id: string
  name: string
  description: string
  group: 'classic-cnn' | 'modern'
  stages: readonly { id: string; label: string; layerName: string }[]
  globalLayer: string
  gradCamLayer: string
  headLabel: string
}

export const DEEP_MODEL_SPECS: readonly DeepModelSpec[] = [
  {
    id: 'alexnet',
    name: 'AlexNet',
    group: 'classic-cnn',
    description: '五层大核卷积与全连接头经典图像分类网络。',
    stages: [
      { id: 'conv1', label: '卷积 1', layerName: 'features.0' },
      { id: 'conv2', label: '卷积 2', layerName: 'features.3' },
      { id: 'conv3', label: '卷积 3', layerName: 'features.6' },
      { id: 'conv4', label: '卷积 4', layerName: 'features.8' },
      { id: 'conv5', label: '卷积 5', layerName: 'features.10' },
    ],
    globalLayer: 'avgpool',
    gradCamLayer: 'features.10',
    headLabel: 'Classifier 全连接',
  },
  {
    id: 'vgg16',
    name: 'VGG-16',
    group: 'classic-cnn',
    description: '堆叠 3×3 卷积与五个池化区块的深度网络。',
    stages: [
      { id: 'block1', label: '区块 1', layerName: 'features.4' },
      { id: 'block2', label: '区块 2', layerName: 'features.9' },
      { id: 'block3', label: '区块 3', layerName: 'features.16' },
      { id: 'block4', label: '区块 4', layerName: 'features.23' },
      { id: 'block5', label: '区块 5', layerName: 'features.28' },
    ],
    globalLayer: 'avgpool',
    gradCamLayer: 'features.28',
    headLabel: 'Classifier 全连接',
  },
  {
    id: 'googlenet',
    name: 'GoogLeNet',
    group: 'classic-cnn',
    description: '使用 Inception 多分支并行卷积结构提取多尺度特征。',
    stages: [
      { id: 'stem', label: '初始卷积', layerName: 'conv1' },
      { id: 'inception3b', label: 'Inception 3b', layerName: 'inception3b' },
      { id: 'inception4c', label: 'Inception 4c', layerName: 'inception4c' },
      { id: 'inception4e', label: 'Inception 4e', layerName: 'inception4e' },
      { id: 'inception5b', label: 'Inception 5b', layerName: 'inception5b' },
    ],
    globalLayer: 'avgpool',
    gradCamLayer: 'inception5b',
    headLabel: 'FC 线性分类头',
  },
  {
    id: 'resnet18',
    name: 'ResNet-18',
    group: 'modern',
    description: '通过跨层残差跳跃连接堆叠四组残差块。',
    stages: [
      { id: 'stem', label: '初始卷积', layerName: 'conv1' },
      { id: 'layer1', label: '残差阶段 1', layerName: 'layer1' },
      { id: 'layer2', label: '残差阶段 2', layerName: 'layer2' },
      { id: 'layer3', label: '残差阶段 3', layerName: 'layer3' },
      { id: 'layer4', label: '残差阶段 4', layerName: 'layer4' },
    ],
    globalLayer: 'avgpool',
    gradCamLayer: 'layer4',
    headLabel: 'FC 线性分类头',
  },
  {
    id: 'mobilenet_v3_large',
    name: 'MobileNetV3-Large',
    group: 'modern',
    description: '结合深度可分离卷积、倒残差与 SE 通道注意力。',
    stages: [
      { id: 'stem', label: '初始卷积', layerName: 'features.0' },
      { id: 'stride4', label: '四倍下采样', layerName: 'features.3' },
      { id: 'stride8', label: '八倍下采样', layerName: 'features.6' },
      { id: 'stride16', label: '十六倍下采样', layerName: 'features.12' },
      { id: 'projection', label: '末层通道投影', layerName: 'features.16' },
    ],
    globalLayer: 'avgpool',
    gradCamLayer: 'features.16',
    headLabel: 'Classifier 分类头',
  },
  {
    id: 'vit_b_16',
    name: 'ViT-B/16',
    group: 'modern',
    description: '将图像切分为 16×16 图块编码并使用自注意力与 CLS token 分类。',
    stages: [
      { id: 'patches', label: '图块投影', layerName: 'conv_proj' },
      { id: 'encoder3', label: '编码块 3', layerName: 'encoder_layer_2' },
      { id: 'encoder6', label: '编码块 6', layerName: 'encoder_layer_5' },
      { id: 'encoder9', label: '编码块 9', layerName: 'encoder_layer_8' },
      { id: 'encoder12', label: '编码块 12', layerName: 'encoder_layer_11' },
    ],
    globalLayer: 'encoder.ln (CLS)',
    gradCamLayer: 'encoder_layer_11.ln_1',
    headLabel: 'MLP Head',
  },
]

export const classificationGroups = [
  {
    id: 'traditional' as const,
    name: '传统分类方法',
    models: [
      { id: 'bow_svm', name: '视觉词袋 + SVM', description: '分步提取 SIFT 局部描述子、聚类视觉词典统计词频并由 SVM 分类。' },
      { id: 'hog_svm', name: 'HOG + SVM', description: '先灰度重采样，再统计分块梯度方向直方图并由校准 SVM 分类。' },
      { id: 'lbp_color_tree', name: 'LBP 与颜色 + 决策树', description: '并行提取 LBP 纹理直方图与 HSV 颜色直方图，拼接后由决策树逐节点判定。' },
    ],
  },
  {
    id: 'classic-cnn' as const,
    name: '经典 CNN',
    models: DEEP_MODEL_SPECS.filter(m => m.group === 'classic-cnn').map(({ id, name, description }) => ({ id, name, description })),
  },
  {
    id: 'modern' as const,
    name: '现代架构',
    models: DEEP_MODEL_SPECS.filter(m => m.group === 'modern').map(({ id, name, description }) => ({ id, name, description })),
  },
]

function sessionKeyOf(metadata?: Readonly<Record<string, unknown>>): string {
  const key = metadata?.sessionKey
  if (typeof key !== 'string' || !key) throw new Error('缺少分类会话缓存，请重新运行')
  return key
}

function traditionalBundle(key: string) {
  const result = getCachedClassify(key)
  if (!result.traditionalArtifacts) throw new Error('后端未返回传统分类产物')
  return { result, artifacts: result.traditionalArtifacts }
}

function buildPredictions(result: ClassificationResult): ClassificationPredictions {
  if (result.paradigm === 'traditional') {
    return {
      predictions: result.predictions,
      labelSpace: result.labelSpace,
      timingMs: result.timingMs,
      backend: result.backend,
      params: result.params,
      decisionScores: result.traditionalArtifacts?.decisionScores,
      decisionPath: result.traditionalArtifacts?.decisionPath,
    }
  }
  const gradCam = result.gradCam
    ?? (result.params.includeGradCam === false
      ? ({ skipped: true, reason: '未开启「生成 Grad-CAM」开关，已跳过梯度类别归因' } satisfies SkippedArtifact)
      : null)
  return {
    predictions: result.predictions,
    labelSpace: result.labelSpace,
    timingMs: result.timingMs,
    backend: result.backend,
    deviceFallback: result.deviceFallback,
    params: result.params,
    gradCam,
  }
}

export const resizedImagePort = port('resized-image', '128×128 标准化图', encodedImage)
export const grayImagePort = port('gray-image', '128×128 灰度图', encodedImage)
export const siftKeypointsPort = port('sift-keypoints', 'SIFT 关键点图', encodedImage)
export const bowHistPort = port('bow-histogram', '64 维视觉词频', traditionalHistogramSchema)
export const hogMapPort = port('hog-map', 'HOG 方向能量图与分布', traditionalHistogramSchema)
export const lbpMapPort = port('lbp-map', 'LBP 纹理伪彩图', encodedImage)
export const lbpHistPort = port('lbp-hist', 'LBP 纹理直方图', traditionalHistogramSchema)
export const hsvHistPort = port('hsv-hist', 'HSV 颜色直方图', traditionalHistogramSchema)
export const fusedHistPort = port('fused-hist', '304 维联合直方图', traditionalHistogramSchema)
export const predictionPort = port('predictions', 'Top-K 双语预测', predictionsSchema)

export const preprocessingPort = port('preprocessing', '224×224 裁剪与统计', preprocessingSchema)
export const stagePorts = [1, 2, 3, 4, 5].map(n => port('stage' + n, '特征阶段 ' + n, featureMapSchema))
export const globalFeaturePort = port('global-feature', '全局特征统计', globalFeatureSchema)
export const featureInPort = port('in', '输入特征', featureMapSchema)
export const featureOutPort = port('out', '输出特征', featureMapSchema)
export const mergeAPort = port('a', '主分支特征', featureMapSchema)
export const mergeBPort = port('b', '旁路捷径特征', featureMapSchema)
export const branchPorts = [1, 2, 3, 4].map(n => port('b' + n, '分支 ' + n, featureMapSchema))
export const globalPoolInputPort = port('feature', '末层空间特征', featureMapSchema)

const imagePort = port('image', '输入图像', rgba)

const traditionalOperations = [
  backendOperation({
    id: 'trad-resize-128',
    label: '128×128 尺寸归一',
    inputs: [imagePort],
    outputs: [resizedImagePort],
    parameters: [modelIdParam, topKControl],
    presentation: {
      description: [
        '尺度统一预处理：无论原图长宽比例如何，均重采样为 128×128 RGB 图像（缩小采用 cv.INTER_AREA 抗混叠、放大采用 cv.INTER_LINEAR），使局部特征采样密度和统计尺度一致。',
        '候选类别数（topK）：传统分类器使用基于 Imagenette-320（10 个 ImageNet 子集类别）离线拟合的本地模型，候选类别数控制最终排行的展示数量（1–10）。',
      ].join('\n'),
      formulas: [{ label: '自适应缩放插值', latex: 'I_{128} = \\mathrm{Resize}\\big(I,\\, (128, 128)\\big)' }],
      codeTemplates: [{
        label: 'cv.resize(image, (128, 128))',
        language: 'python',
        source: `interp = cv.INTER_AREA if max(image.shape[:2]) >= 128 else cv.INTER_LINEAR
resized = cv.resize(image, (128, 128), interpolation=interp)  # -> (128, 128, 3)`,
      }],
    },
  }, async call => {
    const modelId = String(call.parameters.modelId)
    const { key, result } = await fetchCachedClassify(modelId, imageInput(call, 'image'), {
      topK: Number(call.parameters.topK),
    }, call.signal)
    if (!result.traditionalArtifacts) throw new Error('后端未返回传统分类产物')
    return {
      [resizedImagePort.id]: {
        schema: encodedImage,
        value: png(result.traditionalArtifacts.resizedImageBase64),
        metadata: { backend: result.backend, sessionKey: key },
      },
    }
  }),

  backendOperation({
    id: 'trad-bow-sift',
    label: 'SIFT 局部特征提取',
    inputs: [resizedImagePort],
    outputs: [siftKeypointsPort],
    presentation: {
      description: [
        'SIFT 局部描述子：先转成单通道灰度图，再调用 cv.SIFT_create(nfeatures=128) 提取最多 128 个极值关键点及每个点 128 维局部梯度方向描述子。',
        '关键点可视化：通过 DRAW_RICH_KEYPOINTS 在 128×128 图像上以圆圈半径展示局部尺度、以射线展示主方向。',
      ].join('\n'),
      formulas: [{ label: '局部特征描述子维度', latex: 'D \\in \\mathbb{R}^{N \\times 128},\\quad N \\le 128' }],
      codeTemplates: [{
        label: 'cv.SIFT_create(nfeatures=128)',
        language: 'python',
        source: `gray = cv.cvtColor(resized, cv.COLOR_BGR2GRAY)
sift = cv.SIFT_create(nfeatures=128)
keypoints, descriptors = sift.detectAndCompute(gray, None)  # (N, 128)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[resizedImagePort.id])
    const { artifacts } = traditionalBundle(sessionKeyOf(source.metadata))
    return {
      [siftKeypointsPort.id]: { schema: encodedImage, value: png(artifacts.imageBase64), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-bow-encode',
    label: 'K-Means 词典编码',
    inputs: [siftKeypointsPort],
    outputs: [bowHistPort],
    presentation: {
      description: [
        '视觉词典量化：利用 Imagenette-320 训练集离线拟合好的 MiniBatchKMeans(n_clusters=64) 词典，将每个 128 维 SIFT 描述子分配到最近的视觉单词簇。',
        '词频 L2 归一化：统计 64 个视觉单词的出现次数并执行 L2 归一化，消除不同图像检出关键点总数差异的影响，形成固定长度 64 维整图表示。',
      ].join('\n'),
      formulas: [{ label: 'L2 归一化视觉词频', latex: '\\hat{h} = \\frac{h}{\\|h\\|_2},\\quad h_k = \\sum_{i=1}^{N} \\mathbb{I}[\\arg\\min_j \\|d_i - c_j\\|_2 = k]' }],
      codeTemplates: [{
        label: 'MiniBatchKMeans(64) + cv.normalize(NORM_L2)',
        language: 'python',
        source: `if descriptors is None:
    hist = np.zeros(64, dtype=np.float32)
else:
    words = vocabulary.predict(descriptors)  # MiniBatchKMeans(n_clusters=64)
    counts = np.bincount(words, minlength=64).astype(np.float32)
    hist = cv.normalize(counts, None, norm_type=cv.NORM_L2).ravel()`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[siftKeypointsPort.id])
    const { artifacts } = traditionalBundle(sessionKeyOf(source.metadata))
    const value: TraditionalHistogramArtifact = {
      histograms: artifacts.histograms,
      keypointCount: artifacts.keypointCount,
    }
    return {
      [bowHistPort.id]: { schema: traditionalHistogramSchema, value, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-svm-classify',
    label: 'LinearSVC 分类决策',
    inputs: [bowHistPort],
    outputs: [predictionPort],
    presentation: {
      description: [
        'LinearSVC 决策边界：将 64 维 L2 归一化视觉词频直方图送入多类线性支持向量机计算 10 个 Imagenette 类别的决策函数得分，并经 Softmax 转为置信度排行。',
        '候选类别数（topK）：按置信度降序截取前 K（1–10）个候选类别展示，同时在主输出卡片内堆叠 10 类决策值对照表与 Imagenette-10 类别空间说明。',
      ].join('\n'),
      formulas: [{ label: '决策函数与 Softmax 置信度', latex: 'p_c = \\frac{e^{w_c^\\top \\hat{h} + b_c}}{\\sum_{j=1}^{10} e^{w_j^\\top \\hat{h} + b_j}}' }],
      codeTemplates: [{
        label: 'LinearSVC.decision_function + Top-K',
        language: 'python',
        source: `scores = linear_svc.decision_function(hist[None])[0]  # shape: (10,)
probs = np.exp(scores - scores.max())
probs = probs / probs.sum()
top_indices = np.argsort(probs)[::-1][:topK]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[bowHistPort.id])
    const { result } = traditionalBundle(sessionKeyOf(source.metadata))
    return {
      [predictionPort.id]: { schema: predictionsSchema, value: buildPredictions(result), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-hog-preprocess',
    label: '128×128 灰度归一',
    inputs: [imagePort],
    outputs: [grayImagePort],
    parameters: [modelIdParam, topKControl],
    presentation: {
      description: [
        '统一尺寸与灰度化：将图像重采样至 128×128 并转为单通道亮度灰度图，消除颜色偏移并对齐 HOG 窗口的固定网格大小（128×128）。',
        '候选类别数（topK）：控制最终输出的 Imagenette-10 候选排行长度（1–10），不改变灰度图与 HOG 向量提取。',
      ].join('\n'),
      formulas: [{ label: '灰度重采样', latex: 'G = \\mathrm{cvtColor}\\big(\\mathrm{Resize}(I, 128\\times 128),\\, \\mathrm{BGR2GRAY}\\big)' }],
      codeTemplates: [{
        label: 'cv.resize + cv.cvtColor(BGR2GRAY)',
        language: 'python',
        source: `interp = cv.INTER_AREA if max(image.shape[:2]) >= 128 else cv.INTER_LINEAR
resized = cv.resize(image, (128, 128), interpolation=interp)
gray = cv.cvtColor(resized, cv.COLOR_BGR2GRAY)  # -> (128, 128)`,
      }],
    },
  }, async call => {
    const modelId = String(call.parameters.modelId)
    const { key, result } = await fetchCachedClassify(modelId, imageInput(call, 'image'), {
      topK: Number(call.parameters.topK),
    }, call.signal)
    if (!result.traditionalArtifacts) throw new Error('后端未返回传统分类产物')
    const base64 = result.traditionalArtifacts.grayImageBase64 ?? result.traditionalArtifacts.resizedImageBase64
    return {
      [grayImagePort.id]: { schema: encodedImage, value: png(base64), metadata: { backend: result.backend, sessionKey: key } },
    }
  }),

  backendOperation({
    id: 'trad-hog-extract',
    label: 'HOG 梯度方向提取',
    inputs: [grayImagePort],
    outputs: [hogMapPort],
    presentation: {
      description: [
        '局部梯度方向统计：在 128×128 窗口内以 16×16 像素元胞（Cell）、32×32 像素重叠块（Block，步长 16）与 9 个无符号方向区间（0°–180°）统计梯度直方图，共有 7×7=49 个块、每块 2×2=4 个元胞，拼接形成 49×4×9=1764 维特征向量。',
        '视觉呈现：主视图叠加绘制 7×7 块主梯度方向线束，并同一视图内堆叠 9 方向能量分布与特征均值 / L2 范数统计。',
      ].join('\n'),
      formulas: [{ label: 'HOG 描述子维度', latex: 'D = \\left(\\frac{128-32}{16}+1\\right)^2 \\times \\left(\\frac{32}{16}\\right)^2 \\times 9 = 49 \\times 4 \\times 9 = 1764' }],
      codeTemplates: [{
        label: 'cv.HOGDescriptor((128,128), (32,32), (16,16), (16,16), 9)',
        language: 'python',
        source: `hog = cv.HOGDescriptor(
    _winSize=(128, 128),
    _blockSize=(32, 32),
    _blockStride=(16, 16),
    _cellSize=(16, 16),
    _nbins=9,
)
vec = hog.compute(gray).ravel()  # -> shape: (1764,) float32`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[grayImagePort.id])
    const { artifacts } = traditionalBundle(sessionKeyOf(source.metadata))
    const value: TraditionalHistogramArtifact = {
      imageBase64: artifacts.imageBase64,
      imageLabel: 'HOG 方向能量图',
      histograms: artifacts.histograms,
      summary: artifacts.summary,
    }
    return {
      [hogMapPort.id]: { schema: traditionalHistogramSchema, value, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-hog-classify',
    label: '标准化校准 SVM 分类',
    inputs: [hogMapPort],
    outputs: [predictionPort],
    presentation: {
      description: [
        '零均值标准化 + 概率校准 SVM：首先经训练集拟合的 StandardScaler 对 1764 维 HOG 特征标准化，再由 CalibratedClassifierCV(SVC()) 计算 Platt 校准后验概率与 10 类线性/核边界决策值。',
        '候选类别数（topK）：截取置信度前 K（1–10）类排行，并在主输出内堆叠 Imagenette 10 类全部决策分数对比表。',
      ].join('\n'),
      formulas: [{ label: '特征标准化与校准分类', latex: '\\tilde{v} = \\frac{v - \\mu}{\\sigma},\\quad p = \\mathrm{CalibratedSVC}(\\tilde{v}) \\in \\Delta^{10}' }],
      codeTemplates: [{
        label: 'Pipeline(StandardScaler, CalibratedClassifierCV(SVC))',
        language: 'python',
        source: `scaled = scaler.transform(hog_vec[None])            # (1, 1764)
probs = calibrated_svc.predict_proba(scaled)[0]   # Platt 校准概率 (10,)
top_indices = np.argsort(probs)[::-1][:topK]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[hogMapPort.id])
    const { result } = traditionalBundle(sessionKeyOf(source.metadata))
    return {
      [predictionPort.id]: { schema: predictionsSchema, value: buildPredictions(result), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-lbp-extract',
    label: 'LBP 局部纹理编码',
    inputs: [resizedImagePort],
    outputs: [lbpMapPort, lbpHistPort],
    presentation: {
      description: [
        '3×3 局部二值模式（LBP）：按顺时针对比每个像素 8 个紧邻像素与中心灰度的大小（邻域 ≥ 中心记 1、否则记 0），将 8 位二进制编码转为 0–255 纹理值。',
        '纹理直方图：对编码结果统计 256 维频次分布并做 L1 概率归一化，捕捉表面粗糙度与重复纹样特征。',
      ].join('\n'),
      formulas: [{ label: '8 邻域 LBP 算子', latex: '\\mathrm{LBP}(x_c,y_c) = \\sum_{p=0}^{7} s(g_p - g_c)\\,2^p,\\quad s(u)=\\mathbb{I}[u\\ge 0]' }],
      codeTemplates: [{
        label: 'Vectorized 8-Neighbor LBP + 256-bin Histogram',
        language: 'python',
        source: `gray = cv.cvtColor(resized, cv.COLOR_BGR2GRAY)
center = gray[1:-1, 1:-1]
lbp = np.zeros_like(center)
offsets = ((0, 0), (0, 1), (0, 2), (1, 2), (2, 2), (2, 1), (2, 0), (1, 0))
for bit, (y, x) in enumerate(offsets):
    lbp |= (gray[y:y + center.shape[0], x:x + center.shape[1]] >= center).astype(np.uint8) << bit
hist_lbp = cv.calcHist([lbp], [0], None, [256], [0, 256]).ravel()
hist_lbp /= hist_lbp.sum()`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[resizedImagePort.id])
    const { artifacts } = traditionalBundle(sessionKeyOf(source.metadata))
    const lbpHist = artifacts.histograms['LBP'] ? { LBP: artifacts.histograms['LBP'] } : artifacts.histograms
    return {
      [lbpMapPort.id]: { schema: encodedImage, value: png(artifacts.imageBase64), metadata: source.metadata },
      [lbpHistPort.id]: { schema: traditionalHistogramSchema, value: { histograms: lbpHist }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-hsv-extract',
    label: 'HSV 颜色直方图统计',
    inputs: [resizedImagePort],
    outputs: [hsvHistPort],
    presentation: {
      description: [
        'HSV 色彩分解：将 BGR 彩色图像转换至更接近人眼感知的 HSV 空间（H 色相范围 [0, 180)、S 饱和度 [0, 256)、V 明度 [0, 256)）。',
        '分通道直方图：对 H、S、V 各自划分 16 个区间统计像素分布并做 L1 归一化，共构成 3×16=48 维颜色分布向量（与纹理直方图并行互补）。',
      ].join('\n'),
      formulas: [{ label: 'HSV 归一化颜色分布', latex: 'h_{\\mathrm{HSV}} = [h_H^{(16)}\\,\\|\\, h_S^{(16)}\\,\\|\\, h_V^{(16)}] \\in \\mathbb{R}^{48}' }],
      codeTemplates: [{
        label: 'cv.cvtColor(BGR2HSV) + 16-bin Histograms',
        language: 'python',
        source: `hsv = cv.cvtColor(resized, cv.COLOR_BGR2HSV)
hists = []
for ch, limit in enumerate((180, 256, 256)):
    counts = cv.calcHist([hsv], [ch], None, [16], [0, limit]).ravel()
    hists.append(counts / counts.sum())  # 各 16 维归一化`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[resizedImagePort.id])
    const { artifacts } = traditionalBundle(sessionKeyOf(source.metadata))
    const entries = Object.entries(artifacts.histograms).filter(([key]) => key !== 'LBP')
    const histograms = entries.length ? Object.fromEntries(entries) : artifacts.histograms
    return {
      [hsvHistPort.id]: { schema: traditionalHistogramSchema, value: { histograms }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-lbp-concat',
    label: '304 维特征拼接',
    inputs: [lbpHistPort, hsvHistPort],
    outputs: [fusedHistPort],
    presentation: {
      description: [
        '跨模态直方图融合：将纹理支路的 256 维 LBP 概率分布与颜色支路的 48 维 HSV 分布首尾拼接，构成 256 + 48 = 304 维联合描述向量，同时表达局部微结构纹理与整体色彩构成。',
      ].join('\n'),
      formulas: [{ label: '联合特征向量', latex: 'x = [h_{\\mathrm{LBP}}^{(256)}\\,;\\, h_H^{(16)}\\,;\\, h_S^{(16)}\\,;\\, h_V^{(16)}] \\in \\mathbb{R}^{304}' }],
      codeTemplates: [{
        label: 'np.concatenate([hist_lbp, hist_h, hist_s, hist_v])',
        language: 'python',
        source: `feature_vec = np.concatenate([hist_lbp, *hists])  # 256 + 48 = 304 维`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[lbpHistPort.id])
    const { artifacts } = traditionalBundle(sessionKeyOf(source.metadata))
    return {
      [fusedHistPort.id]: { schema: traditionalHistogramSchema, value: { histograms: artifacts.histograms }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'trad-tree-classify',
    label: '决策树逐节点判定',
    inputs: [fusedHistPort],
    outputs: [predictionPort],
    presentation: {
      description: [
        'CART 决策树推理：以 304 维特征向量输入离线训练好的 DecisionTreeClassifier(max_depth=6)，从根节点起沿每个内部节点选定的特定纹理/色阶特征阈值逐层判定左右分支，直至命中叶子节点得到 Imagenette 10 类经验频率分布。',
        '候选类别数（topK）：控制排行仅展示概率最高的 K（1–10）类，并在主输出内直接堆叠命中的完整文字决策路径（节点特征、实测值与判定阈值）。',
      ].join('\n'),
      formulas: [{ label: '叶子节点类别比例', latex: 'p_c = \\frac{N_{\\mathrm{leaf}, c}}{\\sum_{j=1}^{10} N_{\\mathrm{leaf}, j}}' }],
      codeTemplates: [{
        label: 'DecisionTreeClassifier(max_depth=6) + Decision Path',
        language: 'python',
        source: `probs = tree.predict_proba(feature_vec[None])[0]          # shape: (10,)
node_ids = tree.decision_path(feature_vec[None]).indices  # 根节点至叶节点的经过序号
top_indices = np.argsort(probs)[::-1][:topK]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[fusedHistPort.id])
    const { result } = traditionalBundle(sessionKeyOf(source.metadata))
    return {
      [predictionPort.id]: { schema: predictionsSchema, value: buildPredictions(result), metadata: source.metadata },
    }
  }),
]

function deepBundle(key: string): ClassificationResult {
  const result = getCachedClassify(key)
  if (!result.preprocessing) throw new Error('后端未返回深度网络预处理产物')
  return result
}

function readDetailNode(result: ClassificationResult, detailKey: string) {
  const node = result.featureMaps?.residualInputs?.[detailKey] ?? result.featureMaps?.detailNodes?.[detailKey]
  if (node) return node
  if (result.params.includeFeatureMaps === false) {
    return { skipped: true, reason: '未开启「生成特征图」开关，已跳过核心微结构特征可视化' } satisfies SkippedArtifact
  }
  if (detailKey === 'tokens' || detailKey.endsWith('_add1')) {
    return { skipped: true, reason: '此记录缺少归一化前的序列，请重新运行以查看。' } satisfies SkippedArtifact
  }
  return { skipped: true, reason: `后端未返回核心微结构特征（${detailKey}）` } satisfies SkippedArtifact
}

const stageStepOperations = stagePorts.map((outputPort, index) => {
  const inputPort = index === 0 ? preprocessingPort : stagePorts[index - 1]
  return backendOperation({
    id: 'deep-stage-' + (index + 1),
    label: '特征提取阶段 ' + (index + 1),
    inputs: [inputPort],
    outputs: [outputPort],
    presentation: {
      description: '主干阶段特征响应展示：按当前网络第 ' + (index + 1) + ' 阶段输出特征张量计算通道激活统计、均值热力图与高响应通道拼图。',
      codeTemplates: [{
        label: 'Stage ' + (index + 1) + ' Feature Summary',
        language: 'python',
        source: `mean_map = stage_feat[0].mean(dim=0)\ntop4_idx = stage_feat[0].abs().mean(dim=(1, 2)).topk(4).indices`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[inputPort.id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    const stage = result.featureMaps?.stages[index]
    const value = stage ?? ({ skipped: true, reason: '未开启特征图采集，已跳过主干阶段特征提取' } satisfies SkippedArtifact)
    return {
      [outputPort.id]: { schema: featureMapSchema, value, metadata: source.metadata },
    }
  })
})

const microOperations = [
  backendOperation({
    id: 'deep-micro-from-preprocess',
    label: '浅层特征微结构提取',
    inputs: [preprocessingPort],
    outputs: [featureOutPort],
    parameters: [detailKeyParam],
    presentation: {
      description: '浅层卷积单元对预处理归一化后的 3×224×224 张量进行首层特征提取与统计分析。',
      codeTemplates: [{
        label: 'Stem Layer Forward',
        language: 'python',
        source: 'out = stem_layer(x)',
      }],
    },
  }, call => {
    const source = call.read(call.inputs[preprocessingPort.id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    return { [featureOutPort.id]: { schema: featureMapSchema, value: readDetailNode(result, String(call.parameters.detailKey)), metadata: source.metadata } }
  }),

  backendOperation({
    id: 'deep-micro-from-stage4',
    label: '微结构模块入口',
    inputs: [stagePorts[3]],
    outputs: [featureOutPort],
    parameters: [detailKeyParam],
    presentation: {
      description: '将主干特征送入微结构模块单元。',
      codeTemplates: [{
        label: 'Block Entry Forward',
        language: 'python',
        source: 'out = block_entry(x)',
      }],
    },
  }, call => {
    const source = call.read(call.inputs[stagePorts[3].id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    return { [featureOutPort.id]: { schema: featureMapSchema, value: readDetailNode(result, String(call.parameters.detailKey)), metadata: source.metadata } }
  }),

  backendOperation({
    id: 'deep-micro-unary',
    label: '微结构子层运算',
    inputs: [featureInPort],
    outputs: [featureOutPort],
    parameters: [detailKeyParam],
    presentation: {
      description: '执行单个卷积、池化、降维瓶颈、层归一化或注意力子层运算并汇总特征统计。',
      codeTemplates: [{
        label: 'Layer Forward',
        language: 'python',
        source: 'out = layer(x)',
      }],
    },
  }, call => {
    const source = call.read(call.inputs[featureInPort.id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    return { [featureOutPort.id]: { schema: featureMapSchema, value: readDetailNode(result, String(call.parameters.detailKey)), metadata: source.metadata } }
  }),

  backendOperation({
    id: 'deep-micro-merge-2',
    label: '双路合流加法',
    inputs: [mergeAPort, mergeBPort],
    outputs: [featureOutPort],
    parameters: [detailKeyParam],
    presentation: {
      description: '将主路径变换结果 F(x) 与恒等/投影捷径旁路 x 按元素相加，缓解深层梯度退化。',
      formulas: [{ label: '残差连接', latex: 'y = \\mathcal{F}(x) + x' }],
      codeTemplates: [{
        label: 'Residual Add',
        language: 'python',
        source: 'out = main_path + shortcut',
      }],
    },
  }, call => {
    const source = call.read(call.inputs[mergeAPort.id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    return { [featureOutPort.id]: { schema: featureMapSchema, value: readDetailNode(result, String(call.parameters.detailKey)), metadata: source.metadata } }
  }),

  backendOperation({
    id: 'deep-micro-merge-4',
    label: '四路分支拼接',
    inputs: branchPorts,
    outputs: [featureOutPort],
    parameters: [detailKeyParam],
    presentation: {
      description: '沿通道维拼接 1×1、3×3、5×5 近似与 3×3 池化四条并行分支的多尺度特征。',
      codeTemplates: [{
        label: 'torch.cat(..., dim=1)',
        language: 'python',
        source: 'out = torch.cat([branch1, branch2, branch3, branch4], dim=1)',
      }],
    },
  }, call => {
    const source = call.read(call.inputs[branchPorts[0].id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    return { [featureOutPort.id]: { schema: featureMapSchema, value: readDetailNode(result, String(call.parameters.detailKey)), metadata: source.metadata } }
  }),
]

const deepOperations = [
  backendOperation({
    id: 'deep-preprocess-224',
    label: '224×224 裁剪与归一化',
    inputs: [imagePort],
    outputs: [preprocessingPort],
    parameters: [modelIdParam, topKControl, includeFeatureMapsControl, includeGradCamControl, targetClassControl],
    presentation: {
      description: '短边缩放至 256 后中心裁剪为 224×224，执行 ImageNet 均值方差逐通道归一化；同时固定携带候选类别数 topK 与 Grad-CAM 目标类别 targetClassIndex 参数快照。',
      formulas: [{ label: '逐通道归一化', latex: 'x_c^{\\mathrm{norm}}=(x_c-\\mu_c)/\\sigma_c' }],
      codeTemplates: [{
        label: 'torchvision Transforms',
        language: 'python',
        source: `transform = transforms.Compose([
    transforms.Resize(256),
    transforms.CenterCrop(224),
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]),
])
x = transform(image).unsqueeze(0)`,
      }],
    },
  }, async call => {
    const modelId = String(call.parameters.modelId)
    const params: ClassificationParams = {
      topK: Number(call.parameters.topK),
      includeFeatureMaps: Boolean(call.parameters.includeFeatureMaps),
      includeGradCam: Boolean(call.parameters.includeGradCam),
    }
    const target = Number(call.parameters.targetClassIndex)
    if (params.includeGradCam && target >= 0) params.targetClassIndex = target
    const { key, result } = await fetchCachedClassify(modelId, imageInput(call, 'image'), params, call.signal)
    if (!result.preprocessing) throw new Error('后端未返回预处理统计')
    return {
      [preprocessingPort.id]: {
        schema: preprocessingSchema,
        value: result.preprocessing,
        metadata: { backend: result.backend, sessionKey: key },
      },
    }
  }),

  ...stageStepOperations,
  ...microOperations,

  backendOperation({
    id: 'deep-global-pool',
    label: '全局特征汇聚',
    inputs: [globalPoolInputPort],
    outputs: [globalFeaturePort],
    presentation: {
      description: '将末层高维空间特征汇聚为定长全局语义向量。',
      codeTemplates: [{
        label: 'Global Feature Vector',
        language: 'python',
        source: 'feat = torch.flatten(avgpool(x), 1)',
      }],
    },
  }, call => {
    const source = call.read(call.inputs[globalPoolInputPort.id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    const value = result.featureMaps?.globalFeature
      ?? ({ skipped: true, reason: '未采集全局特征统计' } satisfies SkippedArtifact)
    return {
      [globalFeaturePort.id]: { schema: globalFeatureSchema, value, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'deep-classify-head',
    label: '分类头与 Softmax · Grad-CAM',
    inputs: [globalFeaturePort],
    outputs: [predictionPort],
    presentation: {
      description: [
        '全连接分类头输出 1000 类 logit 与 Softmax 置信度，按候选类别数 topK（1–10）截取排行。',
        '结合 Grad-CAM 目标类别 targetClassIndex（−1 默认采用首选类别，亦可输入 0–999 或点击候选行切换对比）计算归因热力图并堆叠于主输出卡片内。',
      ].join('\n'),
      formulas: [
        { label: 'Softmax 概率', latex: 'p_i = \\frac{e^{z_i}}{\\sum_{j=1}^{1000} e^{z_j}}' },
        { label: 'Grad-CAM 归因', latex: 'L^c = \\mathrm{ReLU}\\Big(\\sum_k \\alpha_k^c A^k\\Big),\\quad \\alpha_k^c = \\frac{1}{Z}\\sum_{i,j}\\frac{\\partial y^c}{\\partial A_{ij}^k}' },
      ],
      codeTemplates: [{
        label: 'Linear Head + Top-K + Grad-CAM',
        language: 'python',
        source: `logits = classifier(feat)
probs, idx = logits[0].softmax(dim=0).topk(topK)
target = idx[0] if targetClassIndex < 0 else targetClassIndex
grads = torch.autograd.grad(logits[0, target], activation)[0]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[globalFeaturePort.id])
    const result = deepBundle(sessionKeyOf(source.metadata))
    return {
      [predictionPort.id]: { schema: predictionsSchema, value: buildPredictions(result), metadata: source.metadata },
    }
  }),
]

export const classificationOperations = [...traditionalOperations, ...deepOperations]
