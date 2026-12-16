import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { detectionExperiments } from '../../src/algorithms/detection'
import { detectionCategory } from '../../src/categories/detection'
import { acceptsParameter } from '../../src/core/pipeline/resolve'
import { resolvePipelineSession } from '../../src/stores/run-store'
import {
  detectionOutputSchema, selectiveSearchParameters, slidingWindowParameters,
} from '../../src/operations/backend/detection'
import { backendOperations } from '../../src/executors/backend/operations'

const algorithms = detectionExperiments.map(algorithm => algorithm.id)

function planOf(id: string) {
  const plan = resolvePipelineSession(pipelineRegistry, id, 'python-backend').plan
  expect(plan, id).toBeDefined()
  return plan!
}

test('目标检测分类注册四种方法并按传统与深度分组', () => {
  expect(algorithms).toEqual(['sliding_window_hog', 'selective_search', 'fasterrcnn_resnet50_fpn_v2', 'yolov8n'])
  expect(detectionCategory.id).toBe('object-detection')
  expect(detectionCategory.groups.map(group => [group.id, group.algorithmIds])).toEqual([
    ['traditional', ['sliding_window_hog', 'selective_search']],
    ['deep', ['fasterrcnn_resnet50_fpn_v2', 'yolov8n']],
  ])
  expect(detectionCategory.algorithmIds).toEqual(algorithms)
  const registered = new Set(backendOperations.map(operation => operation.id))
  for (const id of ['hog-pyramid', 'ss-segment', 'fr-rpn', 'yolo-heads', 'yolo-detect']) {
    expect(registered.has(id)).toBe(true)
  }
})

test('四种检测流程的数据端口、参数绑定与主输出闭合', () => {
  for (const id of algorithms) {
    const plan = planOf(id)
    expect(plan.algorithm.executorId).toBe('python-backend')
    expect(plan.algorithm.pipeline.inputNodeIds).toEqual(['original'])
    expect(plan.algorithm.pipeline.outputNodeIds).toHaveLength(1)
    const outputId = plan.algorithm.pipeline.outputNodeIds[0]
    const output = plan.algorithm.pipeline.dataNodes.find(node => node.id === outputId)!
    expect(output.schema).toEqual(detectionOutputSchema)
    for (const node of plan.algorithm.pipeline.dataNodes.filter(node => node.id !== 'original')) {
      expect(node.renderers.length).toBeGreaterThan(0)
    }
    for (const parameter of plan.algorithm.parameters ?? []) {
      expect(plan.algorithm.parameterBindings?.[parameter.id]?.length).toBe(1)
    }
    for (const step of plan.sequence) {
      const description = step.node.presentationOverrides?.description
        ?? step.definition.presentation.description
        ?? ''
      const code = (step.node.presentationOverrides?.codeTemplates ?? step.definition.presentation.codeTemplates ?? [])
        .map(template => template.source).join('\n')
      expect(description.length, `${id}:${step.node.id}`).toBeGreaterThan(10)
      expect(code.length, `${id}:${step.node.id}`).toBeGreaterThan(10)
    }
  }
})

test('滑窗流程展示金字塔、滑窗、HOG、分数与抑制步骤', () => {
  const plan = planOf('sliding_window_hog')
  expect(plan.sequence.map(step => step.node.id)).toEqual([
    'hog-pyramid', 'hog-windows', 'hog-descriptor', 'hog-svm', 'hog-nms', 'hog-detect',
  ])
  expect(plan.algorithm.pipeline.outputNodeIds).toEqual(['detections'])
  expect(plan.algorithm.parameters?.map(parameter => parameter.id)).toEqual(
    ['scale', 'winStride', 'scoreThreshold', 'nmsThreshold'])
  expect(plan.algorithm.pipeline.stages.map(stage => stage.id)).toEqual(['sw-pyramid', 'sw-descriptor', 'sw-output'])
  const descriptions = plan.sequence.map(step => step.node.presentationOverrides?.description
    ?? step.definition.presentation.description ?? '').join('\n')
  for (const id of ['scale', 'winStride', 'scoreThreshold', 'nmsThreshold']) {
    expect(descriptions).toContain(id)
  }
  const scale = plan.algorithm.parameters!.find(parameter => parameter.id === 'scale')!
  expect(acceptsParameter(scale, 1.05)).toBe(true)
  expect(acceptsParameter(scale, 1)).toBe(false)
  const stride = slidingWindowParameters.find(parameter => parameter.id === 'winStride')!
  expect(stride.constraints).toMatchObject({ min: 8, max: 64 })
})

test('选择性搜索只输出候选框，不虚构类别与分数', () => {
  const plan = planOf('selective_search')
  expect(plan.algorithm.pipeline.outputNodeIds).toEqual(['candidates'])
  const output = plan.algorithm.pipeline.dataNodes.find(node => node.id === 'candidates')!
  expect(output.label).toContain('非检测结果')
  expect(plan.algorithm.parameters?.map(parameter => parameter.id)).toEqual(['strategy', 'maxCandidates'])
  expect(selectiveSearchParameters[0].constraints?.choices).toEqual(['fast', 'quality'])
  const candidatesStep = plan.sequence.find(step => step.node.id === 'ss-topn')!
  const description = candidatesStep.node.presentationOverrides?.description
    ?? candidatesStep.definition.presentation.description ?? ''
  expect(description).toContain('没有预测类别或置信度')
  expect(plan.sequence.some(step => step.node.id === 'ss-segment')).toBe(true)
})

test('Faster R-CNN 保留残差、FPN、提议与分类回归双分支', () => {
  const plan = planOf('fasterrcnn_resnet50_fpn_v2')
  expect(plan.sequence.map(step => step.node.id)).toEqual([
    'fr-preprocess', 'fr-backbone', 'fr-fpn', 'fr-rpn', 'fr-roi', 'fr-heads', 'fr-nms', 'fr-detect',
  ])
  const heads = plan.sequence.find(step => step.node.id === 'fr-heads')!
  expect([...heads.outputs.keys()]).toEqual(['cls', 'reg'])
  const nms = plan.sequence.find(step => step.node.id === 'fr-nms')!
  expect([...nms.inputs.keys()]).toEqual(['rpn', 'cls', 'reg'])
  expect(plan.algorithm.parameters?.map(parameter => parameter.id)).toEqual(
    ['scoreThreshold', 'nmsThreshold', 'maxDetections'])
  expect(plan.algorithm.pipeline.stages.map(stage => stage.name)).toEqual([
    'ResNet-50 与 FPN', '区域提议与对齐', '分类、回归与抑制',
  ])
  const descriptions = plan.sequence.map(step => step.node.presentationOverrides?.description
    ?? step.definition.presentation.description ?? '').join('\n')
  for (const id of ['scoreThreshold', 'nmsThreshold', 'maxDetections']) expect(descriptions).toContain(id)
})

test('YOLOv8n 保留 C2f、SPPF、上下行融合与三尺度响应', () => {
  const plan = planOf('yolov8n')
  expect(plan.sequence.map(step => step.node.id)).toEqual([
    'yolo-preprocess', 'yolo-backbone', 'yolo-topdown', 'yolo-p3', 'yolo-bottomup', 'yolo-p5', 'yolo-heads', 'yolo-nms', 'yolo-detect',
  ])
  expect(plan.algorithm.pipeline.stages.map(stage => stage.name)).toEqual([
    'C2f 与 SPPF 骨干', '双向特征融合', '三尺度预测与抑制',
  ])
  const descriptions = plan.sequence.map(step => step.node.presentationOverrides?.description
    ?? step.definition.presentation.description ?? '').join('\n')
  for (const id of ['scoreThreshold', 'nmsThreshold', 'maxDetections']) expect(descriptions).toContain(id)
  expect(descriptions).toContain('C2f')
  expect(descriptions).toContain('SPPF')
})
