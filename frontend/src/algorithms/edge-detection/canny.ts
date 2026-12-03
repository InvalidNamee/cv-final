import type { Algorithm, DataNode, Edge, Stage, StageStep } from '../../core/schema/pipeline'
import type { DataSchema } from '../../core/schema/data'
import type { Category } from '../../core/schema/sample'
import { angle, binary, classifiedEdges, edgeThresholds, gradient, gray, rgba, signedGradient, squaredGradient } from '../../operations/opencv/definitions'

const sampleContract = {
  inputs: [{ name: 'image', schema: rgba, required: true, minCount: 1, maxCount: 1 }],
  constraints: [{ type: 'image-limits', arguments: { maxBytes: 10 * 1024 * 1024, maxDimension: 4096 } }],
}

export const CANNY_NODES = {
  original: 'original', gray: 'gray', smooth: 'smooth',
  gx: 'gradient-x', gy: 'gradient-y', magnitude: 'magnitude', angle: 'angle',
  squared: 'squared', thinned: 'thinned', classes: 'classes', edges: 'edges',
} as const

const nodes = CANNY_NODES
const gradients = [nodes.gx, nodes.gy]
const polar = [nodes.magnitude, nodes.angle, nodes.squared]
const input = (data: string, op: string, portId = 'input'): Edge => ({ id: data + ':' + op, from: { nodeId: data }, to: { nodeId: op, portId } })
const output = (op: string, data: string): Edge => ({ id: op + ':' + data, from: { nodeId: op, portId: data }, to: { nodeId: data } })

function imageNode(id: string, label: string, schema: DataSchema, note?: string, unit?: string, options?: Readonly<Record<string, unknown>>): DataNode {
  return {
    id, label, schema, defaultRenderer: 'image',
    renderers: [{
      rendererId: 'image', bindings: { image: id },
      source: 'actual', note, unit,
      options: options ?? (unit === '°' ? { scale: 255 / 360 } : undefined),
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
  version: '2.0.0',
  presentation: {
    runLabel: '运行 Canny', parameterHeading: 'Canny 阈值',
    parameterHint: '阈值须为整数，且 0 ≤ 低阈值 < 高阈值 ≤ 255',
    flowLabel: 'Canny 流程', comparisonLabel: '原图与边缘图',
  },
  description: '在浏览器内对图像或选定视频帧进行边缘检测。',
  tags: ['edge-detection'],
  sampleContract,
  sampleBindings: { image: nodes.original },
  defaultSampleIds: ['canny-shapes'],
  parameters: edgeThresholds,
  parameterBindings: {
    low: [{ operationNodeId: 'classify-edges', parameterId: 'low' }],
    high: [{ operationNodeId: 'classify-edges', parameterId: 'high' }],
  },
  pipeline: {
    id: 'canny-edge-pipeline', inputNodeIds: [nodes.original], outputNodeIds: [nodes.edges],
    dataNodes: [
      imageNode(nodes.original, '原图', rgba),
      imageNode(nodes.gray, '灰度图', gray),
      imageNode(nodes.smooth, '平滑图', gray),
      imageNode(nodes.gx, '横向梯度', signedGradient, '取绝对值，超过 255 的值以白色显示。'),
      imageNode(nodes.gy, '纵向梯度', signedGradient, '取绝对值，超过 255 的值以白色显示。'),
      imageNode(nodes.magnitude, '梯度幅值', gradient, '幅值超过 255 的位置以白色显示。'),
      imageNode(nodes.angle, '梯度方向', angle, '由暗至亮对应 0°–360°，平坦区域的方向无实际含义。', '°'),
      { id: nodes.squared, label: '平方幅值', schema: squaredGradient, renderers: [] },
      imageNode(nodes.thinned, '细化图', squaredGradient, '按幅值显示候选边缘。', undefined, { sqrt: true }),
      imageNode(nodes.classes, '强弱边缘图', classifiedEdges, '白：强边缘，灰：弱边缘，黑：背景。'),
      imageNode(nodes.edges, '边缘图', binary),
    ],
    operationNodes: [
      { id: 'to-gray', operationId: 'grayscale' },
      { id: 'smooth-image', operationId: 'gaussian', parameterOverrides: { kernel: 5 }, editableParameters: [] },
      { id: 'sobel-gradient', operationId: 'sobel' },
      { id: 'gradient-polar', operationId: 'gradient-polar' },
      { id: 'thin-edges', operationId: 'nonmax' },
      { id: 'classify-edges', operationId: 'edge-threshold' },
      { id: 'link-edges', operationId: 'edge-hysteresis' },
    ],
    edges: [
      input(nodes.original, 'to-gray'), output('to-gray', nodes.gray),
      input(nodes.gray, 'smooth-image'), output('smooth-image', nodes.smooth),
      input(nodes.smooth, 'sobel-gradient'),
      ...gradients.map(id => output('sobel-gradient', id)),
      ...gradients.map(id => input(id, 'gradient-polar', id)),
      ...polar.map(id => output('gradient-polar', id)),
      ...gradients.map(id => input(id, 'thin-edges', id)),
      input(nodes.squared, 'thin-edges', 'squared'), output('thin-edges', nodes.thinned),
      input(nodes.thinned, 'classify-edges', 'thinned'), output('classify-edges', nodes.classes),
      input(nodes.classes, 'link-edges', 'classes'), output('link-edges', nodes.edges),
    ],
    stages: [
      stage('preprocess', '预处理', [nodes.original], [nodes.smooth], [
        { id: 'grayscale', label: '灰度化', operationNodeId: 'to-gray', dataNodeIds: [nodes.gray] },
        { id: 'gaussian', label: '高斯平滑', operationNodeId: 'smooth-image', dataNodeIds: [nodes.smooth] },
      ]),
      stage('gradient', '梯度计算', [nodes.smooth], [...gradients, ...polar], [
        { id: 'sobel', label: 'Sobel 梯度', operationNodeId: 'sobel-gradient', dataNodeIds: gradients },
        { id: 'polar', label: '梯度幅值与方向', operationNodeId: 'gradient-polar', dataNodeIds: polar },
      ]),
      stage('canny', '边缘检测', [...gradients, nodes.squared], [nodes.edges], [
        { id: 'suppress', label: '非极大值抑制', operationNodeId: 'thin-edges', dataNodeIds: [nodes.thinned], explainer: { explainerId: 'suppress', bindings: {} } },
        { id: 'threshold', label: '双阈值分类', operationNodeId: 'classify-edges', dataNodeIds: [nodes.classes], explainer: { explainerId: 'threshold', bindings: {} } },
        { id: 'hysteresis', label: '滞后连接', operationNodeId: 'link-edges', dataNodeIds: [nodes.edges], explainer: { explainerId: 'hysteresis', bindings: {} } },
      ]),
    ],
  },
}

export const edgeDetectionCategory: Category = {
  id: 'edge-detection', name: '边缘检测', sampleContract, semanticTags: ['edge-detection'], algorithmIds: [canny.id],
}
