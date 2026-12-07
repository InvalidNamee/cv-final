import type { Algorithm } from '../core/schema/pipeline'
import { gaborDirections } from '../operations/opencv/basic'
import {
  bowAssignmentsSchema, bowCentersSchema, bowHistogramSchema, clusterCentersSchema, descriptorSchema, featureSamplesSchema, harrisParameters,
  kmeansLabelsSchema, orbKeypointsSchema, vectorSchema,
} from '../operations/opencv/features'
import { angle, cornerOverlay, gradient, gray as graySchema, rgba, signedGradient, squaredGradient } from '../operations/opencv/schemas'
import { frequencySchema, kernelSchema, pointsSchema, responseSchema } from '../operations/opencv/teaching'
import { artifactNode, artifactView as view, imageNode } from './classicImage'
import { baseNodes, buildAlgorithm, type StepDefinition } from './pipelineBuilder'

function harris(): Algorithm {
  const { original, gray } = baseNodes()
  const response = imageNode('response', 'Harris 响应', responseSchema, '响应值可为正或负；显示时取绝对值。')
  response.renderers = [...response.renderers,
    view('harris', { input: 'gray', response: 'response', kept: 'points' }, undefined, 'actual')]
  const points = artifactNode('points', '保留角点', pointsSchema, [
    view('keypoints', { data: 'points', input: 'gray' }), view('data-table', { data: 'points' }),
  ])
  const corners = imageNode('corners', '角点标记图', cornerOverlay)
  return buildAlgorithm({
    id: 'harris', version: '1.0.1', name: 'Harris 角点检测', description: '按 Harris 响应选择角点并标记。',
    parameters: [harrisParameters.k],
    parameterBindings: { k: [
      { operationNodeId: 'harris-response', parameterId: 'k' },
      { operationNodeId: 'harris-select', parameterId: 'k' },
    ] },
    sampleId: 'feature-texture', output: 'corners', tags: ['feature'],
    data: [original, gray, response, points, corners],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'harris-response', operationId: 'harris-response', label: 'Harris 响应', inputs: { input: 'gray' }, outputs: { response } },
      { id: 'harris-select', operationId: 'harris-select', label: '选择角点', inputs: { input: 'gray' }, outputs: { points } },
      { id: 'harris-mark', operationId: 'fast-mark', label: '标记角点', inputs: { input: 'gray', points: 'points' }, outputs: { corners } },
    ],
    presentation: { comparisonLabel: '原图与角点标记图' },
  })
}

function orb(): Algorithm {
  const { original, gray } = baseNodes()
  const keypoints = artifactNode('keypoints', 'ORB 关键点', orbKeypointsSchema, [
    view('keypoints', { data: 'keypoints', input: 'gray' }),
    view('data-table', { data: 'keypoints' }),
    view('orb', { input: 'gray', keypoints: 'keypoints', descriptors: 'descriptors' }, undefined, 'actual'),
  ])
  const descriptors = artifactNode('descriptors', 'ORB 描述子', descriptorSchema, [
    view('heatmap', { data: 'descriptors' }),
  ])
  const corners = imageNode('corners', '关键点标记图', cornerOverlay)
  return buildAlgorithm({
    id: 'orb', name: 'ORB 特征', description: '检测 ORB 关键点并查看 32 字节描述子。',
    sampleId: 'feature-texture', output: 'corners', tags: ['feature'],
    data: [original, gray, keypoints, descriptors, corners],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'orb-detect', operationId: 'orb-detect', label: 'ORB 关键点与描述子', inputs: { input: 'gray' }, outputs: { keypoints, descriptors } },
      { id: 'orb-mark', operationId: 'orb-mark', label: '标记关键点', inputs: { input: 'gray', keypoints: 'keypoints' }, outputs: { image: corners } },
    ],
    presentation: { comparisonLabel: '原图与关键点标记图' },
  })
}

function gaborBank(): Algorithm {
  const { original, gray } = baseNodes()
  const kernels = gaborDirections.map((direction, index) => artifactNode('weights-' + index, `方向 ${direction}° 核`, kernelSchema, [
    view('heatmap', { data: 'weights-' + index }),
  ]))
  const responses = gaborDirections.map((direction, index) => {
    const node = imageNode('response-' + index, `方向 ${direction}° 响应`, responseSchema, '取绝对值显示。')
    node.renderers = [...node.renderers, view('gabor', {
      input: 'gray', kernel: 'weights-' + index, response: 'response-' + index,
    }, { border: 'reflect101' }, 'actual')]
    return node
  })
  const energy = imageNode('energy', '方向能量', responseSchema, '取绝对值显示。')
  const steps: StepDefinition[] = [
    { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
    ...gaborDirections.map((direction, index) => ({
      id: 'gabor-kernel-' + index, operationId: 'gabor-kernel', label: `方向 ${direction}° 核`,
      outputs: { weights: kernels[index] }, parameterOverrides: { theta: direction },
    })),
    ...gaborDirections.map((_, index) => ({
      id: 'gabor-filter-' + index, operationId: 'apply-kernel', label: `方向 ${gaborDirections[index]}° 滤波`,
      inputs: { input: 'gray', weights: 'weights-' + index }, outputs: { response: responses[index] },
    })),
    {
      id: 'gabor-energy', operationId: 'gabor-energy', label: '组合方向能量',
      inputs: { 'response-0': 'response-0', 'response-1': 'response-1', 'response-2': 'response-2', 'response-3': 'response-3' },
      outputs: { energy },
    },
  ]
  return buildAlgorithm({
    id: 'gabor-bank', name: 'Gabor 滤波器组', description: '查看四个方向的 Gabor 核、响应和方向能量。',
    sampleId: 'feature-texture', output: 'energy', tags: ['feature'],
    data: [original, gray, ...kernels, ...responses, energy], steps,
    stages: [
      {
        id: 'gabor-filter-bank',
        name: '四方向 Gabor 滤波组',
        description: '生成 0°/45°/90°/135° 四组 Gabor 卷积核并并行滤波提取各方向纹理响应。',
        steps: [],
        operationNodeIds: [
          'gabor-kernel-0', 'gabor-kernel-1', 'gabor-kernel-2', 'gabor-kernel-3',
          'gabor-filter-0', 'gabor-filter-1', 'gabor-filter-2', 'gabor-filter-3',
        ],
        dataNodeIds: [
          'weights-0', 'weights-1', 'weights-2', 'weights-3',
          'response-0', 'response-1', 'response-2', 'response-3',
        ],
        inputNodeIds: ['gray'],
        outputNodeIds: ['response-0', 'response-1', 'response-2', 'response-3'],
        previewNodeIds: ['response-0', 'response-1', 'response-2', 'response-3'],
        collapsible: true,
        defaultCollapsed: true,
        children: [],
      },
    ],
    presentation: { comparisonLabel: '原图与方向能量图' },
  })
}

function kmeans(): Algorithm {
  const original = imageNode('original', '原图', rgba)
  const features = artifactNode('features', '像素特征', featureSamplesSchema, [
    view('heatmap', { data: 'features' }),
  ])
  const labels = artifactNode('labels', '聚类标签', kmeansLabelsSchema, [
    view('data-table', { data: 'labels' }), view('heatmap', { data: 'labels' }),
  ])
  const centers = artifactNode('centers', '聚类中心', clusterCentersSchema, [view('heatmap', { data: 'centers' })])
  const quantized = imageNode('quantized', '量化图', original.schema)
  return buildAlgorithm({
    id: 'kmeans', name: 'K-Means 聚类', description: '对采样像素颜色聚类并查看中心、标签和量化图。',
    sampleId: 'canny-shapes', output: 'quantized', tags: ['feature'],
    data: [original, features, labels, centers, quantized],
    steps: [
      { id: 'pixel-features', operationId: 'pixel-features', label: '采样像素特征', inputs: { input: 'original' }, outputs: { features } },
      { id: 'cluster', operationId: 'kmeans', label: 'K-Means 聚类', inputs: { input: 'features' }, outputs: { labels, centers } },
      { id: 'quantize', operationId: 'quantize-colors', label: '中心颜色量化', inputs: { input: 'original', centers: 'centers' }, outputs: { image: quantized } },
    ],
    presentation: { comparisonLabel: '原图与量化图' },
  })
}

function bow(): Algorithm {
  const { original, gray } = baseNodes()
  const keypoints = artifactNode('keypoints', 'ORB 关键点', orbKeypointsSchema, [
    view('keypoints', { data: 'keypoints', input: 'gray' }),
    view('orb', { input: 'gray', keypoints: 'keypoints', descriptors: 'descriptors' }, undefined, 'actual'),
  ])
  const descriptors = artifactNode('descriptors', 'ORB 描述子', descriptorSchema, [
    view('heatmap', { data: 'descriptors' }),
  ])
  const centers = artifactNode('centers', '视觉词典', bowCentersSchema, [
    view('heatmap', { data: 'centers' }),
  ])
  const histogram = artifactNode('histogram', '视觉词频', bowHistogramSchema, [
    view('bow-histogram', { data: 'histogram' }), view('heatmap', { data: 'histogram' }),
  ])
  const assignments = artifactNode('assignments', '描述子到视觉词的分配', bowAssignmentsSchema, [
    view('data-table', { data: 'assignments' }),
  ])
  return buildAlgorithm({
    id: 'bow', version: '1.0.1', name: '视觉词袋', description: '用 ORB 描述子构建视觉词典并统计词频。',
    sampleId: 'feature-texture', output: 'histogram', tags: ['feature'],
    data: [original, gray, keypoints, descriptors, centers, assignments, histogram],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'orb-detect', operationId: 'orb-detect', label: 'ORB 描述子', inputs: { input: 'gray' }, outputs: { keypoints, descriptors } },
      { id: 'bow-dictionary', operationId: 'bow-dictionary', label: '构建视觉词典', inputs: { input: 'descriptors' }, outputs: { centers } },
      { id: 'bow-histogram', operationId: 'bow-histogram', label: '分配视觉词并统计词频', inputs: { input: 'descriptors', centers: 'centers' }, outputs: { histogram, assignments } },
    ],
    presentation: { comparisonLabel: '原图与视觉词频' },
  })
}

function featureFusion(): Algorithm {
  const { original, gray } = baseNodes()
  const grayFrequency = artifactNode('gray-frequency', '灰度直方图', frequencySchema, [
    view('histogram', { data: 'gray-frequency' }), view('gray-table', { data: 'gray-frequency' }),
  ])
  const gx = imageNode('gx', '横向梯度', signedGradient, '取绝对值显示。')
  const gy = imageNode('gy', '纵向梯度', signedGradient, '取绝对值显示。')
  const magnitude = imageNode('magnitude', '梯度幅值', gradient, '幅值超过 255 的位置以白色显示。')
  const angleNode = imageNode('angle', '梯度方向', angle, '由暗至亮对应 0°–360°。', '°', { scale: 255 / 360 })
  const squared = artifactNode('squared', '平方幅值', squaredGradient, [view('pixel-grid', { data: 'squared' })])
  const angleFrequency = artifactNode('angle-frequency', '方向直方图', frequencySchema, [
    view('histogram', { data: 'angle-frequency' }),
  ])
  const fused = artifactNode('fused', '拼接特征向量', vectorSchema, [view('heatmap', { data: 'fused' })])
  const grayNormalized = artifactNode('gray-normalized', '归一化灰度直方图', vectorSchema, [view('heatmap', { data: 'gray-normalized' })])
  const angleNormalized = artifactNode('angle-normalized', '归一化方向直方图', vectorSchema, [view('heatmap', { data: 'angle-normalized' })])
  return buildAlgorithm({
    id: 'feature-fusion', version: '1.0.1', name: '特征融合', description: '把灰度与梯度方向直方图分别归一化后拼接为一个特征向量。',
    sampleId: 'feature-texture', output: 'fused', tags: ['feature'],
    data: [original, gray, grayFrequency, gx, gy, magnitude, angleNode, squared, angleFrequency, grayNormalized, angleNormalized, fused],
    steps: [
      { id: 'to-gray', operationId: 'grayscale', label: '灰度化', inputs: { input: 'original' }, outputs: { gray } },
      { id: 'compute-gray-frequency', operationId: 'gray-frequency', label: '灰度直方图', inputs: { input: 'gray' }, outputs: { frequency: grayFrequency } },
      { id: 'sobel', operationId: 'sobel', label: 'Sobel 梯度', inputs: { input: 'gray' }, outputs: { 'gradient-x': gx, 'gradient-y': gy } },
      { id: 'polar', operationId: 'gradient-polar', label: '幅值与方向', inputs: { 'gradient-x': 'gx', 'gradient-y': 'gy' }, outputs: { magnitude, angle: angleNode, squared } },
      { id: 'compute-angle-frequency', operationId: 'angle-histogram', label: '方向直方图', inputs: { input: 'angle' }, outputs: { histogram: angleFrequency } },
      { id: 'normalize-gray', operationId: 'normalize-vector', label: '归一化灰度直方图', inputs: { input: 'gray-frequency' }, outputs: { normalized: grayNormalized } },
      { id: 'normalize-angle', operationId: 'normalize-vector', label: '归一化方向直方图', inputs: { input: 'angle-frequency' }, outputs: { normalized: angleNormalized } },
      { id: 'fusion', operationId: 'feature-fusion', label: '特征拼接', inputs: { left: 'gray-normalized', right: 'angle-normalized' }, outputs: { fused } },
    ],
    stages: [
      {
        id: 'gray-branch',
        name: '灰度特征分支',
        description: '统计灰度直方图并执行 L1 归一化得到灰度特征向量。',
        steps: [],
        operationNodeIds: ['compute-gray-frequency', 'normalize-gray'],
        dataNodeIds: ['gray-frequency', 'gray-normalized'],
        inputNodeIds: ['gray'],
        outputNodeIds: ['gray-normalized'],
        previewNodeIds: ['gray-normalized'],
        collapsible: true,
        defaultCollapsed: false,
        children: [],
      },
      {
        id: 'gradient-branch',
        name: '梯度方向特征分支',
        description: '计算 Sobel 梯度幅值与方向并统计归一化方向直方图。',
        steps: [],
        operationNodeIds: ['sobel', 'polar', 'compute-angle-frequency', 'normalize-angle'],
        dataNodeIds: ['gx', 'gy', 'magnitude', 'angle', 'squared', 'angle-frequency', 'angle-normalized'],
        inputNodeIds: ['gray'],
        outputNodeIds: ['angle-normalized'],
        previewNodeIds: ['magnitude', 'angle-normalized'],
        collapsible: true,
        defaultCollapsed: true,
        children: [],
      },
    ],
    presentation: { comparisonLabel: '原图与拼接特征' },
  })
}

export const featureExperiments = [harris(), orb(), gaborBank(), kmeans(), bow(), featureFusion()]
