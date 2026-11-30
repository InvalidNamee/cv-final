import type { Algorithm, DataNode, Edge, Stage, StageStep } from '../../core/schema/pipeline'
import type { DataSchema } from '../../core/schema/data'
import type { Category } from '../../core/schema/sample'
import { angle, binary, edgeThresholds, gradient, gray, rgba } from '../../operations/opencv/definitions'

const sampleContract = {
  inputs: [{ name: 'image', schema: rgba, required: true, minCount: 1, maxCount: 1 }],
  constraints: [{ type: 'image-limits', arguments: { maxBytes: 10 * 1024 * 1024, maxDimension: 4096 } }],
}

export const CANNY_NODES = {
  original: 'original', gray: 'gray', smooth: 'smooth',
  gx: 'gradient-x', gy: 'gradient-y', magnitude: 'magnitude', angle: 'angle', edges: 'edges',
} as const

const nodes = CANNY_NODES
const gradients = [nodes.gx, nodes.gy, nodes.magnitude, nodes.angle]
const input = (data: string, op: string): Edge => ({ id: data + ':' + op, from: { nodeId: data }, to: { nodeId: op, portId: 'input' } })
const output = (op: string, data: string): Edge => ({ id: op + ':' + data, from: { nodeId: op, portId: data }, to: { nodeId: data } })

function imageNode(id: string, label: string, schema: DataSchema, note?: string, unit?: string): DataNode {
  return {
    id, label, schema, defaultRenderer: 'image',
    renderers: [{
      rendererId: 'image', bindings: { image: id },
      source: note ? 'teaching-preview' : 'actual', note, unit,
      options: unit === '°' ? { scale: 255 / 360 } : undefined,
    }],
  }
}

function stage(
  id: string, name: string, inputNodeIds: readonly string[], outputNodeIds: readonly string[], steps: readonly StageStep[],
): Stage {
  return {
    id, name, inputNodeIds, outputNodeIds, steps, children: [],
    dataNodeIds: [...new Set([...inputNodeIds, ...steps.flatMap(step => step.dataNodeIds ?? [])])],
    operationNodeIds: steps.flatMap(step => step.operationNodeId ? [step.operationNodeId] : []),
  }
}

export const canny: Algorithm = {
  id: 'canny',
  name: 'Canny 边缘检测',
  version: '1.0.0',
  presentation: {
    runLabel: '运行 Canny', parameterHeading: 'Canny 阈值',
    parameterHint: '阈值须为整数，且 0 ≤ 低阈值 < 高阈值 ≤ 255',
    flowLabel: 'Canny 流程', comparisonLabel: '原图与边缘图', teachingPreviewLabel: '梯度教学预览',
  },
  description: '在浏览器内对图像或选定视频帧进行边缘检测。',
  tags: ['edge-detection'],
  sampleContract,
  sampleBindings: { image: nodes.original },
  defaultSampleIds: ['canny-shapes'],
  parameters: edgeThresholds,
  parameterBindings: {
    low: [{ operationNodeId: 'detect-edges', parameterId: 'low' }],
    high: [{ operationNodeId: 'detect-edges', parameterId: 'high' }],
  },
  pipeline: {
    id: 'canny-edge-pipeline', inputNodeIds: [nodes.original], outputNodeIds: [nodes.edges],
    dataNodes: [
      imageNode(nodes.original, '原图', rgba),
      imageNode(nodes.gray, '灰度图', gray),
      imageNode(nodes.smooth, '平滑图', gray),
      imageNode(nodes.gx, '横向梯度', gradient, '取绝对值，超过 255 的值以白色显示。'),
      imageNode(nodes.gy, '纵向梯度', gradient, '取绝对值，超过 255 的值以白色显示。'),
      imageNode(nodes.magnitude, '梯度幅值', gradient, '幅值超过 255 的位置以白色显示。'),
      imageNode(nodes.angle, '梯度方向', angle, '由暗至亮对应 0°–360°，平坦区域的方向无实际含义。', '°'),
      imageNode(nodes.edges, '边缘图', binary),
    ],
    operationNodes: [
      { id: 'to-gray', operationId: 'grayscale' },
      { id: 'smooth-image', operationId: 'gaussian', parameterOverrides: { kernel: 5 }, editableParameters: [] },
      { id: 'preview-gradient', operationId: 'sobel' },
      { id: 'detect-edges', operationId: 'canny' },
    ],
    edges: [
      input(nodes.original, 'to-gray'), output('to-gray', nodes.gray),
      input(nodes.gray, 'smooth-image'), output('smooth-image', nodes.smooth),
      input(nodes.smooth, 'preview-gradient'),
      ...gradients.map(id => output('preview-gradient', id)),
      input(nodes.smooth, 'detect-edges'), output('detect-edges', nodes.edges),
    ],
    stages: [
      stage('preprocess', '预处理', [nodes.original], [nodes.smooth], [
        { id: 'original', label: '原图', dataNodeIds: [nodes.original] },
        { id: 'grayscale', label: '灰度化', operationNodeId: 'to-gray', dataNodeIds: [nodes.gray] },
        { id: 'gaussian', label: '高斯平滑', operationNodeId: 'smooth-image', dataNodeIds: [nodes.smooth] },
      ]),
      stage('gradient', '梯度预览', [nodes.smooth], gradients, [
        { id: 'sobel', label: 'Sobel 梯度', operationNodeId: 'preview-gradient', dataNodeIds: gradients },
      ]),
      stage('canny', '边缘检测', [nodes.smooth], [nodes.edges], [
        { id: 'suppress', label: '非极大值抑制', explainer: { explainerId: 'suppress', bindings: {} }, presentation: {
          description: '沿梯度方向比较两侧幅值，只保留局部峰值，把宽轮廓压细。',
        } },
        { id: 'threshold', label: '双阈值分类', explainer: { explainerId: 'threshold', bindings: {} }, presentation: {
          description: '高于高阈值的是强边缘，高于低阈值但未超过高阈值的是弱边缘，其余是背景。',
        } },
        { id: 'hysteresis', label: '滞后连接', explainer: { explainerId: 'hysteresis', bindings: {} }, presentation: {
          description: '沿相邻像素从强边缘出发，保留能连到强边缘的弱边缘，丢弃孤立的弱边缘。',
        } },
        { id: 'edges', label: '边缘图', operationNodeId: 'detect-edges', dataNodeIds: [nodes.edges] },
      ]),
    ],
  },
}

export const edgeDetectionCategory: Category = {
  id: 'edge-detection', name: '边缘检测', sampleContract, semanticTags: ['edge-detection'], algorithmIds: [canny.id],
}
