import type { DataSchema } from '../../core/schema/data'
import type { ParameterSpec } from '../../core/schema/pipeline'
import type { OperationCall } from '../../core/execution/contracts'
import type {
  BinaryResultPayload, ClusterResultPayload, RegionResultPayload, SemanticResultPayload,
  SegmentationArtifacts, SegmentationResult, SegmentClass,
} from '../../api/segmentation'
import type { FeatureSummary } from '../../api/detection'
import { fetchCachedSegmentation, getCachedSegmentation } from '../../executors/backend/cache'
import { rgba } from '../opencv/schemas'
import { backendOperation, imageInput, port } from './operation'

export const segmentationArtifactSchema: DataSchema = { type: 'segmentation-artifact' }
export const segmentationOutputSchema: DataSchema = { type: 'segmentation-output' }

export const THRESHOLD = 'threshold'
export const WATERSHED = 'watershed'
export const KMEANS = 'color_kmeans'
export const DEEPLAB = 'deeplabv3_resnet50'
export const LRASPP = 'lraspp_mobilenet_v3_large'

export const THRESHOLD_DEFAULTS = { mode: 'fixed', threshold: 127, blockSize: 31, offsetC: 5 }
export const WATERSHED_DEFAULTS = { kernelSize: 3, dilateIterations: 2, seedRatio: 0.4 }
export const KMEANS_DEFAULTS = { clusters: 5 }

export const modeControl: ParameterSpec = {
  id: 'mode', label: '阈值来源', type: 'select', default: 'fixed',
  description: 'fixed 使用手动阈值，otsu 按类间方差自动选取，adaptive 按局部窗口均值逐像素取阈值。',
  control: { controlId: 'select' }, constraints: { choices: ['fixed', 'otsu', 'adaptive'] },
}

export const thresholdControl: ParameterSpec = {
  id: 'threshold', label: '固定阈值', type: 'number', default: 127,
  description: '灰度值大于该阈值的像素判为前景，取值 0–255。',
  constraints: { min: 0, max: 255, integer: true, step: 1 }, control: { controlId: 'number' },
  visibleWhen: { parameterId: 'mode', equals: 'fixed' },
}

export const blockSizeControl: ParameterSpec = {
  id: 'blockSize', label: '局部窗口（奇数）', type: 'number', default: 31,
  description: '局部均值窗口的边长，必须为大于 1 的奇数；窗口越大越平滑、对细节越迟钝。',
  constraints: { min: 3, max: 99, integer: true, step: 2 }, control: { controlId: 'number' },
  visibleWhen: { parameterId: 'mode', equals: 'adaptive' },
}

export const offsetControl: ParameterSpec = {
  id: 'offsetC', label: '局部偏移 C', type: 'number', default: 5,
  description: '局部阈值取窗口均值减 C；C 越大阈值越低，像素越容易判为前景，取值 0–20。',
  constraints: { min: 0, max: 20, integer: true, step: 1 }, control: { controlId: 'number' },
  visibleWhen: { parameterId: 'mode', equals: 'adaptive' },
}

export const kernelControl: ParameterSpec = {
  id: 'kernelSize', label: '去噪核（奇数）', type: 'number', default: 3,
  description: '开运算结构元边长，影响小区域是否被移除，必须为 3–15 的奇数。',
  constraints: { min: 3, max: 15, integer: true, step: 2 }, control: { controlId: 'number' },
}

export const dilateControl: ParameterSpec = {
  id: 'dilateIterations', label: '前景膨胀次数', type: 'number', default: 2,
  description: '前景掩码的膨胀次数，越大未知带越宽、分水岭可生长的空间越大，取值 1–5。',
  constraints: { min: 1, max: 5, integer: true, step: 1 }, control: { controlId: 'number' },
}

export const seedControl: ParameterSpec = {
  id: 'seedRatio', label: '前景种子比例', type: 'number', default: 0.4,
  description: '距离变换最大值乘以该比例作为前景阈值；比例越小种子越多，取值 0.05–0.9。',
  constraints: { min: 0.05, max: 0.9 }, control: { controlId: 'number' },
}

export const clustersControl: ParameterSpec = {
  id: 'clusters', label: '颜色簇数 K', type: 'number', default: 5,
  description: 'K-Means 的颜色簇数量，取值 2–16 且不能超过像素总数。',
  constraints: { min: 2, max: 16, integer: true, step: 1 }, control: { controlId: 'number' },
}

export const thresholdParameters = [modeControl, thresholdControl, blockSizeControl, offsetControl]
export const watershedParameters = [kernelControl, dilateControl, seedControl]
export const kmeansParameters = [clustersControl]

export const imagePort = port('input', '输入图像', rgba)
const grayPort = port('gray', '灰度与直方图', segmentationArtifactSchema)
const sourcePort = port('source', '阈值来源', segmentationArtifactSchema)
const maskPort = port('mask', '二值掩码', segmentationArtifactSchema)
export const binaryOutputPort = port('binary-result', '二值分割结果', segmentationOutputSchema)
const wsBinaryPort = port('binary', '二值化', segmentationArtifactSchema)
const wsOpenedPort = port('opened', '开运算去噪', segmentationArtifactSchema)
const wsDistancePort = port('distance', '距离变换', segmentationArtifactSchema)
const wsSeedsPort = port('seeds', '前景种子', segmentationArtifactSchema)
const wsBackgroundPort = port('background', '确定背景', segmentationArtifactSchema)
const wsUnknownPort = port('unknown', '未知带', segmentationArtifactSchema)
const wsMarkersPort = port('markers', '区域标记', segmentationArtifactSchema)
export const watershedOutputPort = port('regions-result', '分水岭区域', segmentationOutputSchema)
const kmSamplesPort = port('samples', '像素采样', segmentationArtifactSchema)
const kmClustersPort = port('clusters', '聚类标签与中心', segmentationArtifactSchema)
export const kmeansOutputPort = port('clusters-result', '颜色区域', segmentationOutputSchema)
const preprocessPort = port('preprocess', '输入标准化', segmentationArtifactSchema)
const c5Port = port('layer4', '骨干输出 C5', segmentationArtifactSchema)
export const asppPorts = [0, 1, 2, 3, 4].map(index => port('aspp' + index, 'ASPP 分支 ' + index, segmentationArtifactSchema))
const projectionPort = port('projection', '拼接投影', segmentationArtifactSchema)
const logitsPort = port('logits', '类别得分', segmentationArtifactSchema)
export const semanticOutputPort = port('semantic-result', '语义掩码', segmentationOutputSchema)
const lowPort = port('low', '低层细节特征', segmentationArtifactSchema)
const highPort = port('high', '高层语义特征', segmentationArtifactSchema)
const gatePort = port('gate', '全局门控', segmentationArtifactSchema)
const highScoresPort = port('highScores', '高层分类响应', segmentationArtifactSchema)
const lowScoresPort = port('lowScores', '低层分类响应', segmentationArtifactSchema)
const fusionPort = port('fusion', '高低层融合', segmentationArtifactSchema)

export interface SegmentationOutputView {
  kind: 'binary' | 'clusters' | 'regions' | 'semantic'
  backend: SegmentationResult['backend']
  deviceFallback: string | null
  params: SegmentationResult['params']
  timingMs: SegmentationResult['timingMs']
  input: SegmentationResult['input']
  classes: SegmentClass[]
  foregroundShare: number
  allBackground: boolean
  message: string | null
  imageBase64: string
}

export type BinaryOutputView = BinaryResultPayload & SegmentationOutputView
export type ClusterOutputView = ClusterResultPayload & SegmentationOutputView
export type RegionOutputView = RegionResultPayload & SegmentationOutputView
export type SemanticOutputView = SemanticResultPayload & SegmentationOutputView
export type SegmentationOutput = BinaryOutputView | ClusterOutputView | RegionOutputView | SemanticOutputView

function outputPayload<K extends keyof SegmentationArtifacts>(
  result: SegmentationResult, key: K,
): SegmentationOutputView & NonNullable<SegmentationArtifacts[K]> {
  const artifact = result.artifacts[key]
  if (!artifact) throw new Error('后端未返回 ' + String(key) + ' 产物')
  return {
    ...(artifact as object),
    ...(key === 'result' ? { probeSource: result.artifacts.source } : {}),
    backend: result.backend,
    deviceFallback: result.deviceFallback,
    params: result.params,
    timingMs: result.timingMs,
    input: result.input,
    classes: result.classes,
    foregroundShare: result.foregroundShare,
    allBackground: result.allBackground,
    message: result.message,
    imageBase64: 'overlayBase64' in artifact ? artifact.overlayBase64
      : 'boundaryOverlayBase64' in artifact ? artifact.boundaryOverlayBase64
        : 'regionImageBase64' in artifact ? artifact.regionImageBase64
          : 'fullMaskBase64' in artifact ? artifact.fullMaskBase64 : '',
  } as SegmentationOutputView & NonNullable<SegmentationArtifacts[K]>
}

function sessionKeyOf(metadata?: Readonly<Record<string, unknown>>): string {
  const key = metadata?.sessionKey
  if (typeof key !== 'string' || !key) throw new Error('缺少图像分割会话缓存，请重新运行')
  return key
}

function resultOf(metadata?: Readonly<Record<string, unknown>>): SegmentationResult {
  return getCachedSegmentation(sessionKeyOf(metadata))
}

function artifactOf<K extends keyof SegmentationArtifacts>(result: SegmentationResult, key: K): NonNullable<SegmentationArtifacts[K]> {
  const artifact = result.artifacts[key]
  if (!artifact) throw new Error('后端未返回 ' + String(key) + ' 产物')
  return artifact as NonNullable<SegmentationArtifacts[K]>
}

function paramsOf(call: OperationCall, defaults: Record<string, number | string>) {
  return Object.fromEntries(Object.keys(defaults).map(key => [key, call.parameters[key] ?? defaults[key]])) as typeof defaults
}

function fetchEntry(algorithm: string, call: OperationCall, defaults: Record<string, number | string>) {
  const image = imageInput(call, imagePort.id)
  return fetchCachedSegmentation(algorithm, image, paramsOf(call, defaults), call.signal)
}

const metadata = (key: string, result: SegmentationResult) => ({ backend: result.backend, sessionKey: key }) as const
const featureSummary = (summary: FeatureSummary) => summary
const featureSet = (kindLabel: string, items: FeatureSummary[]) => ({
  kind: 'features', kindLabel, items, imageBase64: items[0]?.meanMapBase64 ?? '',
})

const thresholdOperations = [
  backendOperation({
    id: 'th-gray', label: '灰度与直方图', inputs: [imagePort], outputs: [grayPort],
    parameters: thresholdParameters,
    presentation: {
      description: [
        '把彩色图像转成单通道灰度，并统计 0–255 每个灰度级的像素数作为阈值依据。阈值来源 mode 在此随图像一起提交：fixed 使用固定阈值 threshold，otsu 自动选取，adaptive 使用局部窗口 blockSize 与偏移 offsetC。',
        '固定阈值 threshold（0–255）决定整图前景与背景的分界；局部窗口 blockSize 是大于 1 的奇数，窗口越大越平滑；局部偏移 C 从窗口均值中减去，C 越大阈值越低，像素越容易判为前景。切换模式后只显示该模式适用的控件。',
      ].join('\n'),
      formulas: [{ label: '灰度转换', latex: 'G(x,y) = 0.299R + 0.587G + 0.114B' }],
      codeTemplates: [{
        label: 'cv.cvtColor + cv.calcHist',
        language: 'python',
        source: `gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)
counts = cv.calcHist([gray], [0], None, [256], [0, 256]).ravel()`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(THRESHOLD, call, THRESHOLD_DEFAULTS)
    const gray = artifactOf(result, 'gray')
    return {
      [grayPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'gray', ...gray }, metadata: metadata(key, result) },
    }
  }),

  backendOperation({
    id: 'th-source', label: '阈值来源', inputs: [grayPort], outputs: [sourcePort],
    presentation: {
      description: [
        '按模式计算阈值：固定模式直接把 threshold 作为全图阈值；Otsu 遍历 0–254 的候选位置，用两类像素比例 ω₀、ω₁ 与均值 μ₀、μ₁ 计算类间方差 ω₀ω₁(μ₀−μ₁)²，取最大处并排除空类；局部模式对每个像素取 blockSize×blockSize 邻域的均值再减 offsetC 作为该像素阈值。',
        '直方图标出实际使用的全局阈值；Otsu 模式给出候选阈值与类间方差曲线；局部模式给出局部阈值图与窗口参数，不画全局阈值线。',
      ].join('\n'),
      formulas: [
        { label: 'Otsu 类间方差', latex: '\\sigma_b^2(t) = \\omega_0(t)\\omega_1(t)\\left[\\mu_0(t)-\\mu_1(t)\\right]^2' },
        { label: '局部均值阈值', latex: 'T(x,y) = \\mathrm{mean}_{\\mathrm{block}}(G)(x,y) - C' },
      ],
      codeTemplates: [{
        label: 'cv.threshold / cv.adaptiveThreshold',
        language: 'python',
        source: `if mode == "fixed":
    t, mask = cv.threshold(gray, threshold, 255, cv.THRESH_BINARY)
elif mode == "otsu":
    t, mask = cv.threshold(gray, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)
else:
    mask = cv.adaptiveThreshold(gray, 255, cv.ADAPTIVE_THRESH_MEAN_C,
                                cv.THRESH_BINARY, blockSize, offsetC)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[grayPort.id])
    const result = resultOf(source.metadata)
    const threshold = artifactOf(result, 'source')
    const gray = artifactOf(result, 'gray')
    return {
      [sourcePort.id]: {
        schema: segmentationArtifactSchema,
        value: { ...threshold, kind: 'source', histogram: gray.histogram },
        metadata: source.metadata,
      },
    }
  }),

  backendOperation({
    id: 'th-mask', label: '逐像素比较', inputs: [grayPort, sourcePort], outputs: [maskPort],
    presentation: {
      description: [
        '逐像素比较灰度 I 与阈值 T：I > T 记为前景 255，否则为背景 0。固定与 Otsu 模式比较同一个全局阈值；局部模式比较该像素位置的局部阈值，因此光照不均时仍能分开前景。',
        '局部模式可点选任意像素或用方向键移动，核对灰度、阈值与判定结果；局部阈值图与二值掩码来自同一次计算。',
      ].join('\n'),
      formulas: [{ label: '二值判定', latex: 'M(x,y) = \\begin{cases}255 & I(x,y) > T(x,y)\\\\ 0 & \\text{否则}\\end{cases}' }],
      codeTemplates: [{
        label: '逐像素比较',
        language: 'python',
        source: `mask = np.where(gray > threshold_map, 255, 0).astype(np.uint8)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[sourcePort.id])
    const result = resultOf(source.metadata)
    const mask = artifactOf(result, 'mask')
    return {
      [maskPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'mask', ...mask, probeSource: result.artifacts.source }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'th-result', label: '二值分割结果', inputs: [maskPort], outputs: [binaryOutputPort],
    presentation: {
      description: [
        '输出二值掩码、原图叠加与前景占比。全部为背景时明确提示，可调整阈值或切换模式后重新运行。',
        '掩码、叠加图与像素对照来自同一次计算结果，切换展示视图不会重新推理。',
      ].join('\n'),
      codeTemplates: [{
        label: '叠加与占比',
        language: 'python',
        source: `overlay = cv.addWeighted(image, 0.5, color_mask, 0.5, 0)
foreground_share = float((mask > 0).mean())`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[maskPort.id])
    const result = resultOf(source.metadata)
    return {
      [binaryOutputPort.id]: { schema: segmentationOutputSchema, value: outputPayload(result, 'result'), metadata: source.metadata },
    }
  }),
]

const watershedOperations = [
  backendOperation({
    id: 'ws-gray', label: '灰度与二值化', inputs: [imagePort], outputs: [grayPort],
    parameters: watershedParameters,
    presentation: {
      description: [
        '分水岭从灰度与二值前景开始。去噪核 kernelSize、前景膨胀次数 dilateIterations 与前景种子比例 seedRatio 在此随图像提交：核大小影响小区域是否被开运算移除，膨胀次数决定未知带宽度，种子比例决定距离图中的前景范围。',
        '本步输出灰度图及其统计，供后续二值化使用。',
      ].join('\n'),
      codeTemplates: [{
        label: 'cv.cvtColor',
        language: 'python',
        source: `gray = cv.cvtColor(image, cv.COLOR_BGR2GRAY)`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(WATERSHED, call, WATERSHED_DEFAULTS)
    const gray = artifactOf(result, 'gray')
    return {
      [grayPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'gray', ...gray }, metadata: metadata(key, result) },
    }
  }),

  backendOperation({
    id: 'ws-binary', label: 'Otsu 二值化', inputs: [grayPort], outputs: [wsBinaryPort],
    presentation: {
      description: '用 Otsu 自动阈值把灰度图二分为前景与背景，得到分水岭的初始前景区域。',
      formulas: [{ label: 'Otsu 阈值', latex: 't^{*} = \\arg\\max_t \\sigma_b^2(t)' }],
      codeTemplates: [{
        label: 'cv.threshold(THRESH_OTSU)',
        language: 'python',
        source: `t, binary = cv.threshold(gray, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[grayPort.id])
    const result = resultOf(source.metadata)
    const binary = artifactOf(result, 'binary')
    return {
      [wsBinaryPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'binary', ...binary }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-open', label: '开运算去噪', inputs: [wsBinaryPort], outputs: [wsOpenedPort],
    presentation: {
      description: [
        '用 kernelSize×kernelSize 的方形结构元做开运算，移除小噪点并断开细连接。去噪核 kernelSize 必须为 3–15 的奇数；核越大，细节与小区域越容易被移除。',
      ].join('\n'),
      formulas: [{ label: '开运算', latex: 'A\\circ B = (A\\ominus B)\\oplus B' }],
      codeTemplates: [{
        label: 'cv.morphologyEx(MORPH_OPEN)',
        language: 'python',
        source: `kernel = np.ones((kernelSize, kernelSize), np.uint8)
opened = cv.morphologyEx(binary, cv.MORPH_OPEN, kernel)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsBinaryPort.id])
    const result = resultOf(source.metadata)
    const opened = artifactOf(result, 'opened')
    return {
      [wsOpenedPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'opened', ...opened }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-distance', label: '距离变换', inputs: [wsOpenedPort], outputs: [wsDistancePort],
    presentation: {
      description: '对去噪后的前景计算欧氏距离变换，像素值表示到最近背景的距离；距离图越亮表示越靠近区域内部。',
      formulas: [{ label: '距离变换', latex: 'D(p) = \\min_{q\\in \\mathrm{background}} \\lVert p-q\\rVert_2' }],
      codeTemplates: [{
        label: 'cv.distanceTransform(DIST_L2)',
        language: 'python',
        source: `distance = cv.distanceTransform(opened, cv.DIST_L2, 5)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsOpenedPort.id])
    const result = resultOf(source.metadata)
    const distance = artifactOf(result, 'distance')
    return {
      [wsDistancePort.id]: { schema: segmentationArtifactSchema, value: { kind: 'distance', ...distance }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-seeds', label: '前景种子', inputs: [wsDistancePort], outputs: [wsSeedsPort],
    presentation: {
      description: [
        '把距离大于「最大值 × seedRatio」的像素作为确定前景，再取连通分量作为种子，每个种子对应一个待生长区域。前景种子比例 seedRatio 越小，种子覆盖范围越大。',
      ].join('\n'),
      formulas: [{ label: '种子阈值', latex: 'T_{\\mathrm{seed}} = \\rho \\cdot \\max D, \\quad \\rho = \\text{seedRatio}' }],
      codeTemplates: [{
        label: '前景种子与连通分量',
        language: 'python',
        source: `_, sure_fg = cv.threshold(distance, seedRatio * distance.max(), 255, cv.THRESH_BINARY)
seeds, markers = cv.connectedComponents(sure_fg.astype(np.uint8))`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsDistancePort.id])
    const result = resultOf(source.metadata)
    const seeds = artifactOf(result, 'seeds')
    return {
      [wsSeedsPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'seeds', ...seeds }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-background', label: '确定背景', inputs: [wsOpenedPort], outputs: [wsBackgroundPort],
    presentation: {
      description: [
        '把去噪前景膨胀 dilateIterations 次，膨胀区域 D 之外是确定背景。膨胀次数越大，未知带越宽。',
      ].join('\n'),
      formulas: [{ label: '确定背景', latex: 'D = A \\oplus B,\\quad B_{\\mathrm{bg}} = \\overline{D}' }],
      codeTemplates: [{
        label: 'cv.dilate + cv.bitwise_not',
        language: 'python',
        source: `expanded = cv.dilate(opened, kernel, iterations=dilateIterations)
sure_bg = cv.bitwise_not(expanded)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsOpenedPort.id])
    const result = resultOf(source.metadata)
    const background = artifactOf(result, 'background')
    return {
      [wsBackgroundPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'background', ...background }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-unknown', label: '未知带', inputs: [wsSeedsPort, wsBackgroundPort], outputs: [wsUnknownPort],
    presentation: {
      description: '膨胀区域 D 中去掉确定前景 S，剩下的是未知带。分水岭根据原图中相邻像素的颜色差异划分未知带。',
      formulas: [{ label: '未知带', latex: 'U = D \\setminus S' }],
      codeTemplates: [{
        label: '未知带',
        language: 'python',
        source: `unknown = cv.subtract(expanded, sure_fg)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsSeedsPort.id])
    const result = resultOf(source.metadata)
    const unknown = artifactOf(result, 'unknown')
    return {
      [wsUnknownPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'unknown', ...unknown }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-markers', label: '区域标记', inputs: [wsSeedsPort, wsUnknownPort], outputs: [wsMarkersPort],
    presentation: {
      description: [
        '把每个前景种子的连通分量编号后整体加 1，确定背景记为 1，未知带置 0，得到分水岭输入标记。界面展示保留下来的调用前副本，避免和分水岭写回的 −1 边界混淆。',
      ].join('\n'),
      formulas: [{ label: '标记初始化', latex: 'M = \\mathrm{connectedComponents}(\\mathrm{sure\\_fg}) + 1,\\quad M[U] = 0' }],
      codeTemplates: [{
        label: '标记副本',
        language: 'python',
        source: `markers = markers + 1
markers[unknown == 255] = 0
markers_before = markers.copy()`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsSeedsPort.id])
    const result = resultOf(source.metadata)
    const markers = artifactOf(result, 'markers')
    return {
      [wsMarkersPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'markers', ...markers }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'ws-watershed', label: '分水岭生长', inputs: [imagePort, wsMarkersPort], outputs: [watershedOutputPort],
    presentation: {
      description: [
        '以标记为种子，按原始彩色图像相邻像素的颜色差异执行分水岭生长；区域相遇处写回 −1 作为边界。原图叠加红色边界，下附生长后区域图和区域数。',
        '没有有效种子时不执行生长并提示调整种子比例、核大小或膨胀次数。',
      ].join('\n'),
      formulas: [{ label: '分水岭边界', latex: 'M^*[p] = -1 \\quad \\text{当 } p \\text{ 属于两个区域的分水线}' }],
      codeTemplates: [{
        label: 'cv.watershed',
        language: 'python',
        source: `cv.watershed(image, markers)  # markers 中的 -1 即边界
boundary = markers == -1`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[wsMarkersPort.id])
    const result = resultOf(source.metadata)
    return {
      [watershedOutputPort.id]: {
        schema: segmentationOutputSchema,
        value: outputPayload(result, 'boundary'),
        metadata: source.metadata,
      },
    }
  }),
]

const kmeansOperations = [
  backendOperation({
    id: 'km-sample', label: '像素采样', inputs: [imagePort], outputs: [kmSamplesPort],
    parameters: kmeansParameters,
    presentation: {
      description: [
        '把全图 RGB 像素展开为 N×3 浮点样本；颜色簇数 clusters 决定 K-Means 的中心数量，取值 2–16 且不能超过像素总数。',
        '散点图抽取部分样本显示 R/G 两个通道的分布，点的颜色对应所属簇中心；K-Means 本身使用全图像素计算。',
      ].join('\n'),
      formulas: [{ label: '样本矩阵', latex: 'X \\in \\mathbb{R}^{N\\times 3},\\quad N = H\\times W' }],
      codeTemplates: [{
        label: 'RGB 样本',
        language: 'python',
        source: `rgb = cv.cvtColor(image, cv.COLOR_BGR2RGB)
samples = rgb.reshape(-1, 3).astype(np.float32)`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(KMEANS, call, KMEANS_DEFAULTS)
    const samples = artifactOf(result, 'samples')
    return {
      [kmSamplesPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'samples', ...samples }, metadata: metadata(key, result) },
    }
  }),

  backendOperation({
    id: 'km-cluster', label: 'K-Means 聚类', inputs: [kmSamplesPort], outputs: [kmClustersPort],
    presentation: {
      description: [
        '用 K-Means++ 初始化中心，迭代把每个像素分配给最近颜色中心并更新中心，直到中心移动小于阈值或达到迭代上限。簇内平方距离和越小说明颜色分组越紧凑。',
        '标签图用伪彩区分簇编号，色板按编号列出伪彩、实际中心颜色与像素数。',
      ].join('\n'),
      formulas: [{ label: 'K-Means 目标', latex: '\\min_{C}\\sum_{i=1}^{N}\\min_{k}\\lVert x_i - c_k\\rVert^2' }],
      codeTemplates: [{
        label: 'cv.kmeans',
        language: 'python',
        source: `criteria = (cv.TERM_CRITERIA_EPS + cv.TERM_CRITERIA_MAX_ITER, 20, 1.0)
compactness, labels, centers = cv.kmeans(samples, K, None, criteria, 3, cv.KMEANS_PP_CENTERS)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[kmSamplesPort.id])
    const result = resultOf(source.metadata)
    const clusters = artifactOf(result, 'clusters')
    return {
      [kmClustersPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'clusters', ...clusters, imageBase64: clusters.pseudocolorBase64 }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'km-regions', label: '颜色区域', inputs: [kmClustersPort], outputs: [kmeansOutputPort],
    presentation: {
      description: [
        '把每个像素替换为所属簇的中心颜色，得到颜色区域图；区域编号与中心色板一一对应。相同颜色的簇可能由多个不连通区域组成。',
      ].join('\n'),
      codeTemplates: [{
        label: '按中心重着色',
        language: 'python',
        source: `quantized = centers[labels].reshape(image.shape)
region_image = cv.cvtColor(quantized, cv.COLOR_RGB2BGR)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[kmClustersPort.id])
    const result = resultOf(source.metadata)
    return {
      [kmeansOutputPort.id]: { schema: segmentationOutputSchema, value: outputPayload(result, 'regions'), metadata: source.metadata },
    }
  }),
]

const deeplabOperations = [
  backendOperation({
    id: 'dl-preprocess', label: '输入标准化', inputs: [imagePort], outputs: [preprocessPort],
    presentation: {
      description: [
        '把图像转为 RGB，短边缩放到 520 像素，像素缩放到 [0,1] 后按 ImageNet 均值与标准差归一化。深度方法使用固定设置，没有额外可调参数。',
      ].join('\n'),
      formulas: [{ label: '归一化', latex: 'x_c^{\\mathrm{norm}} = \\frac{x_c/255 - \\mu_c}{\\sigma_c}' }],
      codeTemplates: [{
        label: 'torchvision SemanticSegmentation',
        language: 'python',
        source: `transform = weights.transforms()  # Resize(520) + ToTensor + Normalize
x = transform(image).unsqueeze(0)`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(DEEPLAB, call, {})
    const preprocess = artifactOf(result, 'preprocess')
    return {
      [preprocessPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'preprocess', ...preprocess }, metadata: metadata(key, result) },
    }
  }),

  backendOperation({
    id: 'dl-backbone', label: 'ResNet-50 残差骨干', inputs: [preprocessPort], outputs: [c5Port],
    presentation: {
      description: [
        'ResNet-50 残差骨干通过四个阶段逐级下采样，Layer3 与 Layer4 使用膨胀卷积保持空间分辨率。每个阶段的残差块把输入与 F(x) 相加，缓解深层梯度退化。',
        '图为 Layer1–Layer4 的真实特征统计，通道数 256/512/1024/2048。',
      ].join('\n'),
      formulas: [{ label: '残差连接', latex: 'y = \\mathrm{ReLU}(\\mathcal{F}(x) + x)' }],
      codeTemplates: [{
        label: 'ResNet-50 特征',
        language: 'python',
        source: `features = model.backbone(x)  # {"out": layer4}
# hooks: backbone.layer1 ... layer4`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[preprocessPort.id])
    const result = resultOf(source.metadata)
    const backbone = artifactOf(result, 'backbone')
    const high = backbone.stages.find(stage => stage.id === 'layer4')
    if (!high) throw new Error('后端未返回骨干输出 layer4')
    const items = [high, ...backbone.stages.filter(stage => stage !== high)]
    return {
      [c5Port.id]: {
        schema: segmentationArtifactSchema,
        value: featureSet('骨干输出与中间特征', items),
        metadata: source.metadata,
      },
    }
  }),

  backendOperation({
    id: 'dl-aspp', label: 'ASPP 多尺度上下文', inputs: [c5Port], outputs: asppPorts,
    presentation: {
      description: [
        'ASPP 并行使用 1×1 卷积、膨胀率 12/24/36 的空洞卷积和全局平均池化五条分支。膨胀卷积在不增加参数的情况下扩大感受野，全局池化补充整幅图像的上下文，最后把五路 256 通道特征按通道拼接。',
        '每条分支显示本次运行的真实响应，可展开对照不同膨胀率捕捉的尺度。',
      ].join('\n'),
      formulas: [{ label: '空洞卷积感受野', latex: 'R_{\\mathrm{eff}} = R + (k-1)(d-1)' }],
      codeTemplates: [{
        label: 'ASPP 五分支',
        language: 'python',
        source: `aspp = model.classifier[0]  # ASPP(in=2048, rates=(12, 24, 36))
branch = [conv(feature) for conv in aspp.convs]  # 1x1, d12, d24, d36, pool`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[c5Port.id])
    const result = resultOf(source.metadata)
    const aspp = artifactOf(result, 'aspp')
    return Object.fromEntries(asppPorts.map((port, index) => {
      const branch = aspp.branches[index]
      if (!branch) throw new Error('后端未返回 ASPP 分支 ' + index)
      return [port.id, {
        schema: segmentationArtifactSchema,
        value: { kind: 'features', kindLabel: 'ASPP 分支', items: [branch], imageBase64: branch.meanMapBase64 },
        metadata: source.metadata,
      }]
    }))
  }),

  backendOperation({
    id: 'dl-project', label: '拼接投影', inputs: asppPorts, outputs: [projectionPort],
    presentation: {
      description: '把五条分支按通道拼接为 1280 通道特征，再用 1×1 卷积投影回 256 通道并做 BN 与 ReLU，融合不同尺度上下文。',
      formulas: [{ label: '通道拼接与投影', latex: 'z = \\mathrm{ReLU}(\\mathrm{BN}(W_{1\\times1}[b_1;\\dots;b_5]))' }],
      codeTemplates: [{
        label: '拼接 + 1×1 投影',
        language: 'python',
        source: `concat = torch.cat(branches, dim=1)  # 5 × 256 通道
projected = aspp.project(concat)        # 256 通道`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[asppPorts[0].id])
    const result = resultOf(source.metadata)
    const projection = artifactOf(result, 'projection')
    return {
      [projectionPort.id]: {
        schema: segmentationArtifactSchema,
        value: { kind: 'features', kindLabel: '投影特征', items: [projection], imageBase64: projection.meanMapBase64 },
        metadata: source.metadata,
      },
    }
  }),

  backendOperation({
    id: 'dl-head', label: '21 类分类头', inputs: [projectionPort], outputs: [logitsPort],
    presentation: {
      description: '投影特征经 3×3 卷积、BN、ReLU 与 1×1 卷积输出 21 个 VOC 类别的逐像素得分，再双线性上采样回输入尺寸。',
      formulas: [{ label: '逐像素类别得分', latex: 'S_{c}(p) = W_c \\cdot f(p) + b_c' }],
      codeTemplates: [{
        label: 'DeepLabV3 分类头',
        language: 'python',
        source: `scores = projected
for layer in list(model.classifier.children())[1:]:
    scores = layer(scores)
logits = F.interpolate(scores, size=input_size, mode="bilinear", align_corners=False)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[projectionPort.id])
    const result = resultOf(source.metadata)
    const logits = artifactOf(result, 'logits')
    return {
      [logitsPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'logits', ...logits }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'dl-mask', label: '语义掩码', inputs: [logitsPort], outputs: [semanticOutputPort],
    presentation: {
      description: [
        '对 21 类得分取 argmax 得到类别索引图，用最近邻还原到原图尺寸，再生成同色伪彩、原图叠加、边界和全图像素占比表。占比以全图像素为分母并包含背景；选择类别与透明度只改变渲染，不重新推理。',
      ].join('\n'),
      formulas: [{ label: '类别占比', latex: '\\mathrm{share}_c = \\frac{N_c}{H\\times W}' }],
      codeTemplates: [{
        label: 'argmax 与占比',
        language: 'python',
        source: `index = logits.argmax(dim=1)[0].byte().cpu().numpy()
index = cv.resize(index, (width, height), interpolation=cv.INTER_NEAREST)
counts = np.bincount(index.ravel(), minlength=21)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[logitsPort.id])
    const result = resultOf(source.metadata)
    return {
      [semanticOutputPort.id]: { schema: segmentationOutputSchema, value: outputPayload(result, 'semantic'), metadata: source.metadata },
    }
  }),
]

const lrasppOperations = [
  backendOperation({
    id: 'lr-preprocess', label: '输入标准化', inputs: [imagePort], outputs: [preprocessPort],
    presentation: {
      description: '把图像转为 RGB，短边缩放到 520 像素，缩放到 [0,1] 后按 ImageNet 均值与标准差归一化。轻量语义模型使用固定设置，没有额外可调参数。',
      codeTemplates: [{
        label: 'torchvision SemanticSegmentation',
        language: 'python',
        source: `x = weights.transforms()(image).unsqueeze(0)`,
      }],
    },
  }, async call => {
    const { key, result } = await fetchEntry(LRASPP, call, {})
    const preprocess = artifactOf(result, 'preprocess')
    return {
      [preprocessPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'preprocess', ...preprocess }, metadata: metadata(key, result) },
    }
  }),

  backendOperation({
    id: 'lr-backbone', label: 'MobileNetV3 高低层', inputs: [preprocessPort], outputs: [lowPort, highPort],
    presentation: {
      description: [
        'MobileNetV3-Large 的倒残差块逐级提取特征：低层特征保留 8 倍下采样的空间细节，高层特征提供 16 倍下采样的语义。倒残差先 1×1 升维、再深度可分离卷积、最后线性投影，SE 模块按通道重新加权。',
        '图为高低两层真实特征，低层通道少但分辨率高，高层通道多但分辨率低。',
      ].join('\n'),
      formulas: [{ label: '倒残差', latex: 'y = \\mathrm{Project}(\\mathrm{DWConv}(\\mathrm{Expand}(x)))' }],
      codeTemplates: [{
        label: 'MobileNetV3 特征',
        language: 'python',
        source: `features = model.backbone(x)  # {"low": C2, "high": C5}
low, high = features["low"], features["high"]`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[preprocessPort.id])
    const result = resultOf(source.metadata)
    const backbone = artifactOf(result, 'backbone')
    return Object.fromEntries([lowPort, highPort].map((port, index) => {
      const stage = backbone.stages.find(item => item.id === (index === 0 ? 'low' : 'high'))
      if (!stage) throw new Error('后端未返回 ' + (index === 0 ? '低层' : '高层') + '特征')
      return [port.id, {
        schema: segmentationArtifactSchema,
        value: { kind: 'features', kindLabel: index === 0 ? '低层细节' : '高层语义', items: [stage], imageBase64: stage.meanMapBase64 },
        metadata: source.metadata,
      }]
    }))
  }),

  backendOperation({
    id: 'lr-gate', label: '全局池化门控', inputs: [highPort], outputs: [gatePort],
    presentation: {
      description: '对原始高层特征做全局平均池化，用 1×1 卷积和 Sigmoid 产生 128 个通道权重。每个权重作用于对应投影通道的全部空间位置。',
      formulas: [{ label: '通道门控', latex: 's = \\sigma(W_s\\,\\mathrm{GAP}(H) + b_s)' }],
      codeTemplates: [{ label: '全局门控', language: 'python', source: 's = classifier.scale(high)  # N × 128 × 1 × 1' }],
    },
  }, call => {
    const source = call.read(call.inputs[highPort.id])
    const gate = artifactOf(resultOf(source.metadata), 'gate')
    return {
      [gatePort.id]: { schema: segmentationArtifactSchema, value: featureSet('通道门控', [gate]), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'lr-high', label: '门控加权与高层分类', inputs: [highPort, gatePort, lowPort], outputs: [highScoresPort],
    presentation: {
      description: '原始高层特征经 1×1 卷积、BN 和 ReLU 投影到 128 通道，逐通道乘以门控权重。按低层特征的空间尺寸双线性上采样，再用 1×1 卷积输出 21 类响应。低层输入在此仅提供目标尺寸。',
      formulas: [{ label: '高层分类', latex: 'S_{high}=W_h\\,\\mathrm{Interp}_{H_l,W_l}(\\mathrm{CBR}(H)\\odot s)+b_h' }],
      codeTemplates: [{
        label: '加权、上采样与分类', language: 'python',
        source: `x = classifier.cbr(high) * s
x = F.interpolate(x, size=low.shape[-2:], mode="bilinear", align_corners=False)
high_scores = classifier.high_classifier(x)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[highPort.id])
    const highScores = artifactOf(resultOf(source.metadata), 'highScores')
    return {
      [highScoresPort.id]: { schema: segmentationArtifactSchema, value: featureSet('高层类别响应', [highScores]), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'lr-low', label: '低层分类响应', inputs: [lowPort], outputs: [lowScoresPort],
    presentation: {
      description: '低层特征直接由 1×1 卷积输出 21 类低层响应，保留边界细节。',
      formulas: [{ label: '低层响应', latex: 'S_{low} = W_l L + b_l' }],
      codeTemplates: [{
        label: '低层分类头',
        language: 'python',
        source: `low_scores = classifier.low_classifier(low)  # (N, 21, H/8, W/8)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[lowPort.id])
    const result = resultOf(source.metadata)
    const lowScores = artifactOf(result, 'lowScores')
    return {
      [lowScoresPort.id]: { schema: segmentationArtifactSchema, value: featureSet('低层类别响应', [lowScores]), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'lr-fuse', label: '高低层相加', inputs: [highScoresPort, lowScoresPort], outputs: [fusionPort],
    presentation: {
      description: [
        '两路 21 类响应已对齐到低层分辨率，逐类别、逐像素相加，得到融合类别得分。门控补充全局上下文，低层支路补充边界细节，这正是 LRASPP 的轻量融合思想。',
      ].join('\n'),
      formulas: [{ label: '融合得分', latex: 'S = S_{low} + S_{high}' }],
      codeTemplates: [{
        label: '高低层相加',
        language: 'python',
        source: `fused = low_scores + high_scores`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[highScoresPort.id])
    const result = resultOf(source.metadata)
    const fusion = artifactOf(result, 'fusion')
    return {
      [fusionPort.id]: { schema: segmentationArtifactSchema, value: featureSet('融合得分', [fusion]), metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'lr-head', label: '上采样与类别得分', inputs: [fusionPort], outputs: [logitsPort],
    presentation: {
      description: '融合后的 21 类得分双线性上采样到输入尺寸，作为逐像素类别 logits。',
      codeTemplates: [{
        label: '上采样',
        language: 'python',
        source: `out = F.interpolate(fused, size=input.shape[-2:], mode="bilinear", align_corners=False)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[fusionPort.id])
    const result = resultOf(source.metadata)
    const logits = artifactOf(result, 'logits')
    return {
      [logitsPort.id]: { schema: segmentationArtifactSchema, value: { kind: 'logits', ...logits }, metadata: source.metadata },
    }
  }),

  backendOperation({
    id: 'lr-mask', label: '语义掩码', inputs: [logitsPort], outputs: [semanticOutputPort],
    presentation: {
      description: [
        '对 21 类得分取 argmax 得到类别索引图，用最近邻还原到原图尺寸，并生成同色伪彩、原图叠加、边界和包含背景的全图占比表。类别高亮与透明度只改变渲染，不重新推理。',
      ].join('\n'),
      codeTemplates: [{
        label: 'argmax 与占比',
        language: 'python',
        source: `index = out.argmax(dim=1)[0].byte().cpu().numpy()
index = cv.resize(index, (width, height), interpolation=cv.INTER_NEAREST)`,
      }],
    },
  }, call => {
    const source = call.read(call.inputs[logitsPort.id])
    const result = resultOf(source.metadata)
    return {
      [semanticOutputPort.id]: { schema: segmentationOutputSchema, value: outputPayload(result, 'semantic'), metadata: source.metadata },
    }
  }),
]

export const segmentationOperations = [
  ...thresholdOperations,
  ...watershedOperations,
  ...kmeansOperations,
  ...deeplabOperations,
  ...lrasppOperations,
]

