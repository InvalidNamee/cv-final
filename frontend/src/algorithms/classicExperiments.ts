import type { Algorithm, DataNode, Stage } from '../core/schema/pipeline'
import { cornerOverlay, gray, rgba } from '../operations/opencv/definitions'
import {
  countSchema, fastThreshold, frequencySchema, kernelSchema, lookupSchema, pointsSchema,
  ratioSchema, responseSchema, scaledSchema,
} from '../operations/opencv/teaching'
import { artifactNode, artifactView as view, classicImageContract, imageNode, input, output } from './classicImage'
import { canny } from './edge-detection/canny'

type Step = { id: string; inputs: Record<string, string>; outputs: Record<string, DataNode> }

function experiment(
  id: string,
  name: string,
  steps: Step[],
  result: DataNode,
  sampleId = 'canny-shapes',
  stages: readonly Stage[] = [],
): Algorithm {
  const original = imageNode('original', '原图', rgba)
  const mono = imageNode('gray', '灰度图', gray)
  mono.renderers = [...mono.renderers, view('point-trace', { gray: 'gray', original: 'original' }, { kind: 'gray' }, 'teaching-preview')]
  const sequence = [{ id: 'to-gray', inputs: { input: original.id }, outputs: { gray: mono } }, ...steps]
  return {
    id, name, description: name, version: '2.0.0', tags: ['classic'], sampleContract: classicImageContract,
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
      stages: [...stages],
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
  return experiment(id, name, [
    { id: kernelOp, inputs: {}, outputs: { weights } },
    { id: 'apply-kernel', inputs: { input: 'gray', weights: weights.id }, outputs: { response } },
    { id: 'quantize-image', inputs: { response: response.id }, outputs: { image: result } },
  ], result)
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
const equalized = imageNode('equalized', '均衡图', gray)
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
], equalized, 'shapes-low-contrast', [
  {
    id: 'histogram-mapping',
    name: '直方图统计与映射构造',
    description: '统计灰度频数与累计分布，缩放量化生成整数查找表。',
    steps: [],
    operationNodeIds: ['gray-frequency', 'gray-cumulative', 'gray-scale', 'gray-quantize'],
    dataNodeIds: ['frequency', 'count', 'ratio', 'scaled', 'lookup'],
    inputNodeIds: ['gray'],
    outputNodeIds: ['lookup'],
    previewNodeIds: ['lookup'],
    collapsible: true,
    defaultCollapsed: true,
    children: [],
  },
])

const candidates = artifactNode('candidates', '抑制前候选', pointsSchema, [
  view('fast-ring', { data: 'candidates', input: 'gray' }, {}, 'teaching-preview'),
  view('keypoints', { data: 'candidates', input: 'gray' }),
])
const retained = artifactNode('kept', '保留角点', pointsSchema, [
  view('keypoints', { data: 'kept', before: 'candidates', input: 'gray' }),
  view('fast-ring', { data: 'kept', input: 'gray' }, {}, 'teaching-preview'),
])
const corners = imageNode('corners', '角点标记图', cornerOverlay, '彩色圆圈标记检出的角点。图中无标记表示检出 0 个角点。')
const fast = experiment('fast-corners', 'FAST 角点检测', [
  { id: 'fast-candidates', inputs: { input: 'gray' }, outputs: { points: candidates } },
  { id: 'fast-suppress', inputs: { input: 'gray', candidates: candidates.id }, outputs: { points: retained } },
  { id: 'fast-mark', inputs: { input: 'gray', points: retained.id }, outputs: { corners } },
], corners)
fast.parameters = [fastThreshold]
fast.parameterBindings = { threshold: ['fast-candidates', 'fast-suppress'].map(operationNodeId => ({
  operationNodeId, parameterId: 'threshold',
})) }

export const classicExperiments = [
  canny,
  convolution('gaussian', '高斯平滑', 'gaussian-kernel', imageNode('smooth', '平滑图', gray)),
  histogram,
  convolution('preset-convolution', '预设核卷积', 'preset-kernel', imageNode('filtered', '卷积结果', gray)),
  fast,
]
