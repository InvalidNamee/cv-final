import type { Algorithm, Stage, StageStep } from '../../core/schema/pipeline'
import { artifactNode, artifactView as view, classicImageContract, imageNode, input, output } from '../shared/classicImage'
import { angle, binary, classifiedEdges, edgeThresholds, gradient, gray, rgba, signedGradient, squaredGradient } from '../../operations/opencv/definitions'
import { componentSchema, kernelSchema, responseSchema } from '../../operations/opencv/teaching'

export const CANNY_NODES = {
  original: 'original', gray: 'gray', smooth: 'smooth',
  gx: 'gradient-x', gy: 'gradient-y', magnitude: 'magnitude', angle: 'angle',
  squared: 'squared', thinned: 'thinned', classes: 'classes', edges: 'edges',
} as const

const nodes = CANNY_NODES
const gradients = [nodes.gx, nodes.gy]
const polar = [nodes.magnitude, nodes.angle, nodes.squared]
const smoothWeights = 'gaussian-weights'
const smoothResponse = 'gaussian-response'
const labels = 'component-labels'

function withTrace(node: ReturnType<typeof imageNode>, kind: string, bindings: Record<string, string>) {
  return { ...node, renderers: [...node.renderers, view('point-trace', bindings, { kind }, 'teaching-preview')] }
}

function stage(
  id: string,
  name: string,
  inputNodeIds: readonly string[],
  outputNodeIds: readonly string[],
  steps: readonly StageStep[],
  extra?: Partial<Pick<Stage, 'description' | 'collapsible' | 'defaultCollapsed' | 'previewNodeIds' | 'color'>>,
): Stage {
  return {
    id, name, inputNodeIds, outputNodeIds, steps, children: [],
    collapsible: true,
    defaultCollapsed: false,
    ...extra,
    dataNodeIds: [...new Set([...inputNodeIds, ...steps.flatMap(step => step.dataNodeIds ?? [])])],
    operationNodeIds: steps.flatMap(step => step.operationNodeId ? [step.operationNodeId] : []),
  }
}

export const canny: Algorithm = {
  id: 'canny',
  name: 'Canny 边缘检测',
  version: '3.0.0',
  presentation: {
    runLabel: '运行 Canny', parameterHeading: 'Canny 阈值',
    parameterHint: '阈值须为整数，且 0 ≤ 低阈值 < 高阈值 ≤ 255',
    flowLabel: 'Canny 流程', comparisonLabel: '原图与边缘图',
  },
  description: '在浏览器内对图像或选定视频帧进行边缘检测。',
  tags: ['basic'],
  sampleContract: classicImageContract,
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
      withTrace(imageNode(nodes.gray, '灰度图', gray), 'gray', { gray: nodes.gray, original: nodes.original }),
      imageNode(nodes.smooth, '平滑图', gray),
      artifactNode(smoothWeights, '卷积核权重', kernelSchema, [
        view('heatmap', { data: smoothWeights }, { gaussian: true }),
      ]),
      artifactNode(smoothResponse, '平滑累加响应', responseSchema, [
        view('convolution', { input: nodes.gray, kernel: smoothWeights, response: smoothResponse, result: nodes.smooth },
          { border: 'reflect101' }, 'teaching-preview'),
        view('pixel-grid', { data: smoothResponse }),
      ]),
      withTrace(imageNode(nodes.gx, '横向梯度', signedGradient, '取绝对值，超过 255 的值以白色显示。'),
        'sobel-x', { input: nodes.smooth, response: nodes.gx }),
      withTrace(imageNode(nodes.gy, '纵向梯度', signedGradient, '取绝对值，超过 255 的值以白色显示。'),
        'sobel-y', { input: nodes.smooth, response: nodes.gy }),
      withTrace(imageNode(nodes.magnitude, '梯度幅值', gradient, '幅值超过 255 的位置以白色显示。'),
        'polar', { gx: nodes.gx, gy: nodes.gy, magnitude: nodes.magnitude, angle: nodes.angle, squared: nodes.squared }),
      imageNode(nodes.angle, '梯度方向', angle, '由暗至亮对应 0°–360°，平坦区域的方向无实际含义。', '°', { scale: 255 / 360 }),
      imageNode(nodes.squared, '平方幅值', squaredGradient, '按幅值显示平方梯度。', undefined, { sqrt: true }),
      withTrace(imageNode(nodes.thinned, '细化图', squaredGradient, '按幅值显示候选边缘。', undefined, { sqrt: true }),
        'nonmax', { angle: nodes.angle, squared: nodes.squared, thinned: nodes.thinned }),
      withTrace(imageNode(nodes.classes, '强弱边缘图', classifiedEdges, '白：强边缘，灰：弱边缘，黑：背景。'),
        'threshold', { thinned: nodes.thinned, classes: nodes.classes }),
      withTrace(imageNode(nodes.edges, '边缘图', binary), 'hysteresis',
        { classes: nodes.classes, labels, edges: nodes.edges }),
      artifactNode(labels, '八连通区域编号', componentSchema, [
        view('point-trace', { classes: nodes.classes, labels, edges: nodes.edges }, { kind: 'hysteresis' }, 'teaching-preview'),
        view('pixel-grid', { data: labels }),
      ]),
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
      output('smooth-image', smoothWeights, 'weights'), output('smooth-image', smoothResponse, 'response'),
      input(nodes.smooth, 'sobel-gradient'),
      ...gradients.map(id => output('sobel-gradient', id)),
      ...gradients.map(id => input(id, 'gradient-polar', id)),
      ...polar.map(id => output('gradient-polar', id)),
      ...gradients.map(id => input(id, 'thin-edges', id)),
      input(nodes.squared, 'thin-edges', 'squared'), output('thin-edges', nodes.thinned),
      input(nodes.thinned, 'classify-edges', 'thinned'), output('classify-edges', nodes.classes),
      input(nodes.classes, 'link-edges', 'classes'), output('link-edges', nodes.edges),
      output('link-edges', labels, 'labels'),
    ],
    stages: [
      stage('preprocess', '预处理', [nodes.original], [nodes.smooth], [
        { id: 'grayscale', label: '灰度化', operationNodeId: 'to-gray', dataNodeIds: [nodes.gray] },
        { id: 'gaussian', label: '高斯平滑', operationNodeId: 'smooth-image', dataNodeIds: [nodes.smooth, smoothWeights, smoothResponse],
          presentation: { codeTemplates: [{ label: '权重应用与量化', language: 'javascript',
            source: 'cv.filter2D(gray, response, cv.CV_32F, weights)\nresponse.convertTo(smooth, cv.CV_8U)' }] } },
      ], {
        description: '将输入图像转为灰度图并做 5×5 高斯平滑降噪。',
        previewNodeIds: [nodes.smooth],
      }),
      stage('gradient', '梯度计算', [nodes.smooth], [...gradients, ...polar], [
        { id: 'sobel', label: 'Sobel 梯度', operationNodeId: 'sobel-gradient', dataNodeIds: gradients },
        { id: 'polar', label: '梯度幅值与方向', operationNodeId: 'gradient-polar', dataNodeIds: polar },
      ], {
        description: '计算横向、纵向 Sobel 梯度并转换为梯度幅值与方向。',
        previewNodeIds: [nodes.magnitude],
      }),
      stage('canny', '边缘检测', [...gradients, nodes.squared], [nodes.edges], [
        { id: 'suppress', label: '非极大值抑制', operationNodeId: 'thin-edges', dataNodeIds: [nodes.thinned], explainer: { explainerId: 'suppress', bindings: {} } },
        { id: 'threshold', label: '双阈值分类', operationNodeId: 'classify-edges', dataNodeIds: [nodes.classes], explainer: { explainerId: 'threshold', bindings: {} } },
        { id: 'hysteresis', label: '滞后连接', operationNodeId: 'link-edges', dataNodeIds: [nodes.edges, labels], explainer: { explainerId: 'hysteresis', bindings: {} } },
      ], {
        description: '依次执行非极大值抑制、双阈值分类与滞后连通连接。',
        previewNodeIds: [nodes.thinned, nodes.classes],
      }),
    ],
  },
}
