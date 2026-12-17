import { grouped } from '../shared/stages'
import type { Algorithm, DataNode } from '../../core/schema/pipeline'
import {
  componentStatsSchema, hueSchema, integralSchema, saturationSchema, statsSchema, transformSchema, valueSchema,
} from '../../operations/opencv/basic'
import { binary as binarySchema, cornerOverlay, gray as graySchema, rgba } from '../../operations/opencv/schemas'
import { componentSchema, countSchema, frequencySchema, kernelSchema, lookupSchema, ratioSchema, responseSchema, scaledSchema } from '../../operations/opencv/teaching'
import { artifactNode, artifactView as view, classicImageContract, imageNode, input, output } from '../shared/classicImage'
import { baseNodes, buildAlgorithm } from '../shared/pipelineBuilder'
import { canny } from './canny'

function colorSpace(): Algorithm {
  const { original, gray } = baseNodes()
  const hue = imageNode('hue', '色相 H', hueSchema, 'H 的显示范围 0–179。')
  const saturation = imageNode('saturation', '饱和度 S', saturationSchema)
  const value = imageNode('value', '明度 V', valueSchema)
  return buildAlgorithm({
    id: 'color-space', name: '颜色空间转换', description: '把彩色原图转换为灰度或 HSV 通道。',
    sampleId: 'canny-shapes', output: 'gray',
    data: [original, gray, hue, saturation, value],
    steps: [{
      id: 'convert-space', operationId: 'color-space', label: '颜色空间转换',
      inputs: { input: 'original' }, outputs: { gray, hue, saturation, value },
    }],
    presentation: { comparisonLabel: '原图与灰度图' },
  })
}

function grayNormalize(): Algorithm {
  const { original, gray } = baseNodes()
  const normalized = imageNode('normalized', '归一化图', graySchema)
  const stats = artifactNode('stats', '实际最小/最大值', statsSchema, [view('data-table', { data: 'stats' })])
  return buildAlgorithm({
    id: 'gray-normalize', name: '灰度归一化', description: '按实际最小值和最大值把灰度拉伸到 0–255。',
    sampleId: 'shapes-low-contrast', output: 'normalized',
    data: [original, gray, normalized, stats],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      {
        id: 'normalize-gray', operationId: 'gray-normalize', label: '最小最大拉伸',
        inputs: { input: 'gray' }, outputs: { image: normalized, stats },
      },
    ],
    presentation: { comparisonLabel: '原图与归一化图' },
  })
}

function geometricNormalize(): Algorithm {
  const original = imageNode('original', '原图', rgba)
  const normalized = imageNode('normalized', '归一化图', rgba)
  const transform = artifactNode('transform', '实际仿射矩阵', transformSchema, [view('heatmap', { data: 'transform' })])
  return buildAlgorithm({
    id: 'geometric-normalize', name: '几何归一化', description: '按旋转角度和缩放比例构造仿射矩阵并重采样。',
    sampleId: 'canny-shapes', output: 'normalized',
    data: [original, normalized, transform],
    steps: [{
      id: 'warp-image', operationId: 'geometric-normalize', label: '旋转与缩放',
      inputs: { input: 'original' }, outputs: { image: normalized, matrix: transform },
    }],
    presentation: { comparisonLabel: '原图与几何归一化图' },
  })
}

function medianFilter(): Algorithm {
  const { original, gray } = baseNodes()
  const filtered = imageNode('filtered', '中值滤波图', graySchema)
  filtered.renderers = [...filtered.renderers,
    view('median', { input: 'gray', output: 'filtered' }, undefined, 'actual')]
  return buildAlgorithm({
    id: 'median-filter', version: '1.0.1', name: '中值滤波', description: '用邻域中值抑制孤立噪声并保留边缘。',
    sampleId: 'basic-detail', output: 'filtered',
    data: [original, gray, filtered],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'apply-median', operationId: 'median-filter', label: '中值滤波', inputs: { input: 'gray' }, outputs: { image: filtered } },
    ],
    presentation: { comparisonLabel: '原图与中值滤波图' },
  })
}

function contrastAdjust(): Algorithm {
  const { original, gray } = baseNodes()
  const adjusted = imageNode('adjusted', '对比度调整图', graySchema)
  const before = artifactNode('before-frequency', '调整前灰度频数', frequencySchema, [
    view('histogram', { data: 'before-frequency' }),
  ])
  const after = artifactNode('after-frequency', '调整后灰度频数', frequencySchema, [
    view('histogram', { data: 'after-frequency', before: 'before-frequency', beforeImage: 'gray', afterImage: 'adjusted' }),
  ])
  return buildAlgorithm({
    id: 'contrast-adjust', name: '对比度调整', description: '按增益缩放灰度并截断到 0–255。',
    sampleId: 'basic-detail', output: 'adjusted',
    data: [original, gray, adjusted, before, after],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'adjust-contrast', operationId: 'contrast-adjust', label: '增益与饱和', inputs: { input: 'gray' }, outputs: { image: adjusted } },
      { id: 'compute-before', operationId: 'gray-frequency', label: '调整前分布', inputs: { input: 'gray' }, outputs: { frequency: before } },
      { id: 'compute-after', operationId: 'gray-frequency', label: '调整后分布', inputs: { input: 'adjusted' }, outputs: { frequency: after } },
    ],
    presentation: { comparisonLabel: '调整前后对比' },
  })
}

function gaborEnhancement(): Algorithm {
  const { original, gray } = baseNodes()
  const weights = artifactNode('weights', 'Gabor 核', kernelSchema, [
    view('heatmap', { data: 'weights' }),
  ])
  const response = imageNode('response', 'Gabor 响应', responseSchema, '取绝对值显示。')
  response.renderers = [...response.renderers,
    view('gabor', { input: 'gray', kernel: 'weights', response: 'response' }, { border: 'reflect101' }, 'actual')]
  const image = imageNode('image', '增强图', graySchema)
  return buildAlgorithm({
    id: 'gabor-enhancement', version: '1.0.1', name: 'Gabor 增强', description: '用选定方向的 Gabor 核增强纹理。',
    sampleId: 'feature-texture', output: 'image',
    data: [original, gray, weights, response, image],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'gabor-kernel', operationId: 'gabor-kernel', label: '生成 Gabor 核', outputs: { weights } },
      { id: 'gabor-filter', operationId: 'apply-kernel', label: 'Gabor 滤波', inputs: { input: 'gray', weights: 'weights' }, outputs: { response } },
      { id: 'gabor-quantize', operationId: 'display-response', label: '响应绝对值显示', inputs: { response: 'response' }, outputs: { image } },
    ],
    presentation: { comparisonLabel: '原图与 Gabor 增强图' },
  })
}

function edgeDerivative(): Algorithm {
  const { original, gray } = baseNodes()
  const weights = artifactNode('weights', '边缘核', kernelSchema, [
    view('heatmap', { data: 'weights' }),
  ])
  const response = imageNode('response', '边缘响应', responseSchema, '保留正负号；显示图取绝对值。')
  response.renderers = [...response.renderers,
    view('convolution', { input: 'gray', kernel: 'weights', response: 'response', result: 'image' },
      { border: 'reflect101', absolute: true }, 'actual')]
  const image = imageNode('image', '响应显示图', graySchema)
  return buildAlgorithm({
    id: 'edge-derivative', version: '1.0.1', name: '边缘与导数响应', description: '用 Roberts、Prewitt、Sobel、Laplacian、Kirsch 或 LoG 核提取边缘。',
    sampleId: 'canny-shapes', output: 'image',
    data: [original, gray, weights, response, image],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'edge-kernel', operationId: 'edge-kernel', label: '生成边缘核', outputs: { weights } },
      { id: 'apply-edge', operationId: 'apply-kernel', label: '卷积响应', inputs: { input: 'gray', weights: 'weights' }, outputs: { response } },
      { id: 'quantize-edge', operationId: 'display-response', label: '响应绝对值显示', inputs: { response: 'response' }, outputs: { image } },
    ],
    presentation: { comparisonLabel: '原图与边缘响应图' },
  })
}

function logDog(): Algorithm {
  const { original, gray } = baseNodes()
  const first = imageNode('first', '第一尺度高斯图', graySchema)
  const second = imageNode('second', '第二尺度高斯图', graySchema, 'LoG 模式下与第一尺度相同。')
  const response = imageNode('response', 'LoG/DoG 响应', responseSchema, '保留正负号；显示图取绝对值。')
  const image = imageNode('image', '响应显示图', graySchema)
  return buildAlgorithm({
    id: 'log-dog', name: 'LoG 与 DoG', description: '查看高斯拉普拉斯或不同尺度高斯差分的响应。',
    sampleId: 'basic-detail', output: 'image',
    data: [original, gray, first, second, response, image],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      {
        id: 'log-dog-filter', operationId: 'log-dog', label: '尺度运算',
        inputs: { input: 'gray' }, outputs: { first, second, response, image },
      },
    ],
    presentation: { comparisonLabel: '原图与尺度响应图' },
  })
}

function integralImage(): Algorithm {
  const { original, gray } = baseNodes()
  const integral = imageNode('integral', '积分图', integralSchema, '按最大值缩放显示。')
  integral.renderers = [...integral.renderers,
    view('integral', { input: 'gray', integral: 'integral' }, undefined, 'actual')]
  return buildAlgorithm({
    id: 'integral-image', name: '积分图', description: '计算灰度图的积分图并查看矩形区域和。',
    sampleId: 'basic-detail', output: 'integral',
    data: [original, gray, integral],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'build-integral', operationId: 'integral-image', label: '计算积分图', inputs: { input: 'gray' }, outputs: { integral } },
    ],
    presentation: { comparisonLabel: '原图与积分图' },
  })
}

function connectedComponents(): Algorithm {
  const { original, gray } = baseNodes()
  const binary = imageNode('binary', '二值图', binarySchema)
  const labels = artifactNode('labels', '区域标签', componentSchema, [
    view('label-map', { image: 'labels' }), view('pixel-grid', { data: 'labels' }),
  ])
  const stats = artifactNode('stats', '区域统计', componentStatsSchema, [view('data-table', { data: 'stats' })])
  const colored = imageNode('colored', '区域着色图', cornerOverlay)
  return buildAlgorithm({
    id: 'connected-components', name: '连通域分析', description: '二值化后标记八连通区域并查看统计。',
    sampleId: 'classic-coins', output: 'colored',
    data: [original, gray, binary, labels, stats, colored],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'threshold', operationId: 'threshold-image', label: '二值化', inputs: { input: 'gray' }, outputs: { binary } },
      {
        id: 'components', operationId: 'connected-components', label: '连通域标记',
        inputs: { binary: 'binary' }, outputs: { labels, stats, colored },
      },
    ],
    presentation: { comparisonLabel: '原图与区域着色图' },
  })
}

type Step = { id: string; inputs: Record<string, string>; outputs: Record<string, DataNode> }

function experiment(
  id: string,
  name: string,
  steps: Step[],
  result: DataNode,
  sampleId = 'canny-shapes',
): Algorithm {
  const { original, gray: mono } = baseNodes()
  const sequence = [{ id: 'to-gray', inputs: { input: original.id }, outputs: { gray: mono } }, ...steps]
  return {
    id, name, description: name, version: '2.0.0', tags: ['basic'], sampleContract: classicImageContract,
    sampleBindings: { image: original.id }, defaultSampleIds: [sampleId],
    presentation: { comparisonLabel: '原图与' + result.label },
    pipeline: {
      id: id + '-pipeline', inputNodeIds: [original.id], outputNodeIds: [result.id],
      dataNodes: [original, ...sequence.flatMap(step => Object.values(step.outputs))],
      operationNodes: sequence.map(step => ({ id: step.id, operationId: step.id === 'to-gray' ? 'grayscale'
        : step.id === 'output-frequency' ? 'gray-frequency' : step.id })),
      edges: sequence.flatMap(step => [
        ...Object.entries(step.inputs).map(([port, node]) => input(node, step.id, port)),
        ...Object.entries(step.outputs).map(([port, node]) => output(step.id, node.id, port)),
      ]),
      stages: [],
    },
  }
}

function convolution(id: string, name: string, kernelOp: string, result: DataNode) {
  const weights = artifactNode('weights', '卷积核权重', kernelSchema, [
    view('heatmap', { data: 'weights' }, { gaussian: kernelOp === 'gaussian-kernel' }),
  ])
  const response = artifactNode('response', '浮点卷积响应', responseSchema, [
    view('convolution', { input: 'gray', kernel: weights.id, response: 'response', result: result.id },
      { border: 'reflect101' }, 'teaching-preview'),
    view('pixel-grid', { data: 'response' }), view('pixel-row', { data: 'response' }),
  ])
  return filterStages(experiment(id, name, [
    { id: kernelOp, inputs: {}, outputs: { weights } },
    { id: 'apply-kernel', inputs: { input: 'gray', weights: weights.id }, outputs: { response } },
    { id: 'quantize-image', inputs: { response: response.id }, outputs: { image: result } },
  ], result), kernelOp, 'apply-kernel', 'quantize-image')
}

const frequency = artifactNode('frequency', '原图灰度频数', frequencySchema, [
  view('histogram', { data: 'frequency' }, { prefix: true }), view('gray-table', { data: 'frequency' }, { column: '频数' }),
])
const counts = artifactNode('count', '累计计数', countSchema, [
  view('gray-curve', { data: 'count' }, { prefix: true, unit: '累计像素数' }),
  view('gray-table', { data: 'count', frequency: 'frequency' }, { column: '累计计数', prefix: true }),
])
const ratio = artifactNode('ratio', '累计比例', ratioSchema, [
  view('gray-curve', { data: 'ratio' }, { prefix: true, unit: '比例' }),
  view('gray-table', { data: 'ratio', frequency: 'frequency', count: 'count' }, { column: '累计比例', prefix: true }),
])
const scaled = artifactNode('scaled', '浮点灰度映射', scaledSchema, [
  view('gray-table', { data: 'scaled', ratio: 'ratio' }, { column: '缩放值' }),
  view('gray-curve', { data: 'scaled' }),
])
const lookup = artifactNode('lookup', '整数查找表', lookupSchema, [
  view('gray-match', { data: 'lookup' }), view('gray-table', { data: 'lookup', scaled: 'scaled' }, { column: '整数输出' }),
  view('gray-curve', { data: 'lookup' }, { step: true }),
])
const equalized = imageNode('equalized', '均衡图', graySchema)
equalized.renderers = [...equalized.renderers, view('gray-match', { data: 'lookup', input: 'gray', output: 'equalized' })]
const afterFrequency = artifactNode('after-frequency', '均衡前后灰度分布', frequencySchema, [
  view('histogram', { data: 'after-frequency', before: 'frequency', beforeImage: 'gray', afterImage: 'equalized' }), view('gray-table', { data: 'after-frequency', frequency: 'frequency' },
    { column: '均衡后频数' }),
])
const histogram = experiment('histogram-equalization', '直方图均衡化', [
  { id: 'gray-frequency', inputs: { input: 'gray' }, outputs: { frequency } },
  { id: 'gray-cumulative', inputs: { frequency: frequency.id }, outputs: { count: counts, ratio } },
  { id: 'gray-scale', inputs: { ratio: ratio.id }, outputs: { scaled } },
  { id: 'gray-quantize', inputs: { scaled: scaled.id }, outputs: { lookup } },
  { id: 'gray-apply-lookup', inputs: { input: 'gray', lookup: lookup.id }, outputs: { equalized } },
  { id: 'output-frequency', inputs: { input: equalized.id }, outputs: { frequency: afterFrequency } },
], equalized, 'shapes-low-contrast')

function filterStages(algorithm: Algorithm, kernel: string, filter: string, display: string) {
  return grouped(algorithm,
    ['prepare', '灰度与卷积核', ['to-gray', kernel]],
    ['filter', '卷积与量化', [filter, display]])
}

export const basicExperiments = [
  colorSpace(), grayNormalize(), geometricNormalize(), medianFilter(), contrastAdjust(),
  filterStages(gaborEnhancement(), 'gabor-kernel', 'gabor-filter', 'gabor-quantize'),
  filterStages(edgeDerivative(), 'edge-kernel', 'apply-edge', 'quantize-edge'),
  logDog(), integralImage(),
  grouped(connectedComponents(),
    ['binary', '灰度与二值化', ['to-gray', 'threshold']],
    ['regions', '区域标记与统计', ['components']]),
  convolution('gaussian', '高斯平滑', 'gaussian-kernel', imageNode('smooth', '平滑图', graySchema)),
  grouped(histogram,
    ['histogram-mapping', '直方图统计与映射构造', ['gray-frequency', 'gray-cumulative', 'gray-scale', 'gray-quantize']],
    ['histogram-apply', '查表与分布核验', ['gray-apply-lookup', 'output-frequency']]),
  convolution('preset-convolution', '预设核卷积', 'preset-kernel', imageNode('filtered', '卷积结果', graySchema)),
  canny,
]
