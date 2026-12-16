import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { segmentationExperiments } from '../../src/algorithms/segmentation'
import { segmentationCategory } from '../../src/categories/segmentation'
import { acceptsParameter } from '../../src/core/pipeline/resolve'
import { resolvePipelineSession } from '../../src/stores/run-store'
import {
  modeControl, segmentationOutputSchema, thresholdParameters,
} from '../../src/operations/backend/segmentation'
import { backendOperations } from '../../src/executors/backend/operations'

const algorithms = segmentationExperiments.map(algorithm => algorithm.id)
const expectedSteps: Record<string, string[]> = {
  threshold: ['th-gray', 'th-source', 'th-mask', 'th-result'],
  watershed: ['ws-gray', 'ws-binary', 'ws-open', 'ws-background', 'ws-distance', 'ws-seeds', 'ws-unknown', 'ws-markers', 'ws-watershed'],
  color_kmeans: ['km-sample', 'km-cluster', 'km-regions'],
  deeplabv3_resnet50: ['dl-preprocess', 'dl-backbone', 'dl-aspp', 'dl-project', 'dl-head', 'dl-mask'],
  lraspp_mobilenet_v3_large: ['lr-preprocess', 'lr-backbone', 'lr-gate', 'lr-high', 'lr-low', 'lr-fuse', 'lr-head', 'lr-mask'],
}

function planOf(id: string) {
  const plan = resolvePipelineSession(pipelineRegistry, id, 'python-backend').plan
  expect(plan, id).toBeDefined()
  return plan!
}

test('图像分割分类注册五种方法并按传统与深度分组', () => {
  expect(algorithms).toEqual(['threshold', 'watershed', 'color_kmeans', 'deeplabv3_resnet50', 'lraspp_mobilenet_v3_large'])
  expect(segmentationCategory.id).toBe('image-segmentation')
  expect(segmentationCategory.groups.map(group => [group.id, group.algorithmIds])).toEqual([
    ['traditional', ['threshold', 'watershed', 'color_kmeans']],
    ['deep', ['deeplabv3_resnet50', 'lraspp_mobilenet_v3_large']],
  ])
  const registered = new Set(backendOperations.map(operation => operation.id))
  for (const id of ['th-source', 'ws-watershed', 'km-cluster', 'dl-aspp', 'lr-fuse']) {
    expect(registered.has(id)).toBe(true)
  }
})

test('五种分割流程的步骤、参数与主输出闭合', () => {
  for (const id of algorithms) {
    const plan = planOf(id)
    expect(plan.algorithm.executorId).toBe('python-backend')
    expect(plan.algorithm.pipeline.inputNodeIds).toEqual(['original'])
    expect(plan.algorithm.pipeline.outputNodeIds).toHaveLength(1)
    expect(plan.sequence.map(step => step.node.id)).toEqual(expectedSteps[id])
    const outputId = plan.algorithm.pipeline.outputNodeIds[0]
    const output = plan.algorithm.pipeline.dataNodes.find(node => node.id === outputId)!
    expect(output.schema).toEqual(segmentationOutputSchema)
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

test('阈值分割按模式联动控件并在原理中说明全部参数', () => {
  const plan = planOf('threshold')
  expect(plan.algorithm.parameters?.map(parameter => parameter.id)).toEqual(
    ['mode', 'threshold', 'blockSize', 'offsetC'])
  expect(modeControl.constraints?.choices).toEqual(['fixed', 'otsu', 'adaptive'])
  expect(thresholdParameters[1].visibleWhen).toEqual({ parameterId: 'mode', equals: 'fixed' })
  expect(thresholdParameters[2].visibleWhen).toEqual({ parameterId: 'mode', equals: 'adaptive' })
  expect(thresholdParameters[3].visibleWhen).toEqual({ parameterId: 'mode', equals: 'adaptive' })
  expect(acceptsParameter(thresholdParameters[2], 30)).toBe(true)
  expect(thresholdParameters[2].constraints).toMatchObject({ min: 3, max: 99 })
  const descriptions = plan.sequence.map(step => step.node.presentationOverrides?.description
    ?? step.definition.presentation.description ?? '').join('\n')
  for (const id of ['mode', 'threshold', 'blockSize', 'offsetC']) expect(descriptions).toContain(id)
  expect(plan.algorithm.pipeline.stages.map(stage => stage.id)).toEqual([
    'th-source-stage', 'th-mask-stage',
  ])
})

test('分水岭展示两路汇合与标记步骤', () => {
  const plan = planOf('watershed')
  expect(plan.algorithm.parameters?.map(parameter => parameter.id)).toEqual(
    ['kernelSize', 'dilateIterations', 'seedRatio'])
  const markers = plan.sequence.find(step => step.node.id === 'ws-markers')!
  expect([...markers.inputs.keys()]).toEqual(['seeds', 'unknown'])
  const unknown = plan.sequence.find(step => step.node.id === 'ws-unknown')!
  expect([...unknown.inputs.keys()]).toEqual(['seeds', 'background'])
  const boundary = plan.sequence.find(step => step.node.id === 'ws-watershed')!
  expect([...boundary.inputs.keys()]).toEqual(['input', 'markers'])
  const descriptions = plan.sequence.map(step => step.node.presentationOverrides?.description
    ?? step.definition.presentation.description ?? '').join('\n')
  for (const id of ['kernelSize', 'dilateIterations', 'seedRatio']) expect(descriptions).toContain(id)
  expect(plan.algorithm.pipeline.stages.map(stage => stage.id)).toEqual([
    'ws-binary-stage', 'ws-markers-stage', 'ws-watershed-stage',
  ])
})

test('颜色 K-Means 的 K 约束与流程', () => {
  const plan = planOf('color_kmeans')
  expect(plan.algorithm.parameters?.map(parameter => parameter.id)).toEqual(['clusters'])
  expect(acceptsParameter(plan.algorithm.parameters![0], 16)).toBe(true)
  expect(acceptsParameter(plan.algorithm.parameters![0], 17)).toBe(false)
  expect(plan.algorithm.pipeline.stages.map(stage => stage.id)).toEqual([
    'km-clusters-stage', 'km-regions-stage',
  ])
})

test('DeepLabV3 展示五条 ASPP 并行分支与拼接投影', () => {
  const plan = planOf('deeplabv3_resnet50')
  const aspp = plan.sequence.find(step => step.node.id === 'dl-aspp')!
  expect([...aspp.outputs.keys()]).toEqual(['aspp0', 'aspp1', 'aspp2', 'aspp3', 'aspp4'])
  const project = plan.sequence.find(step => step.node.id === 'dl-project')!
  expect([...project.inputs.keys()]).toEqual(['aspp0', 'aspp1', 'aspp2', 'aspp3', 'aspp4'])
  expect(plan.algorithm.pipeline.stages.map(stage => stage.id)).toEqual([
    'dl-backbone', 'dl-aspp', 'dl-head',
  ])
  expect(plan.algorithm.parameters).toEqual([])
})

test('LRASPP 保留高低层、门控乘法与相加融合', () => {
  const plan = planOf('lraspp_mobilenet_v3_large')
  const backbone = plan.sequence.find(step => step.node.id === 'lr-backbone')!
  expect([...backbone.outputs.keys()]).toEqual(['low', 'high'])
  const gate = plan.sequence.find(step => step.node.id === 'lr-gate')!
  expect([...gate.outputs.keys()]).toEqual(['gate'])
  const fuse = plan.sequence.find(step => step.node.id === 'lr-fuse')!
  expect([...fuse.inputs.keys()]).toEqual(['highScores', 'lowScores'])
  expect(plan.algorithm.pipeline.stages.map(stage => stage.id)).toEqual([
    'lr-backbone', 'lr-fusion', 'lr-head',
  ])
})

test('DeepLabV3 示例从投影张量开始，仅完整模型返回 out', () => {
  const spec = planOf('deeplabv3_resnet50').sequence.find(s => s.node.id === 'dl-head')!.definition.presentation
  const code = spec.codeTemplates![0].source
  expect(code).toContain('projected')
  expect(code).toContain('list(model.classifier.children())[1:]')
  expect(code).toContain('align_corners=False')
  expect(code).not.toContain('["out"]')
})

test('LR-ASPP 原始高层双分支先加权再分类，融合仅接收两路类别响应', () => {
  const steps = planOf('lraspp_mobilenet_v3_large').sequence
  const step = (id: string) => steps.find(s => s.node.id === id)!
  expect([...step('lr-gate').inputs.keys()]).toEqual(['high'])
  expect([...step('lr-high').inputs.keys()]).toEqual(['high', 'gate', 'low'])
  expect([...step('lr-fuse').inputs.keys()]).toEqual(['highScores', 'lowScores'])
  const code = (id: string) => step(id).definition.presentation.codeTemplates![0].source
  expect(code('lr-gate')).toContain('scale(high)')
  expect(code('lr-high')).toMatch(/cbr\(high\) \* s[\s\S]*interpolate[\s\S]*high_classifier/)
  expect(code('lr-low')).toContain('low_classifier(low)')
  expect(code('lr-fuse')).toContain('low_scores + high_scores')
})

test('分水岭阶段边界包含开运算共享与末段原图', () => {
  const [first, markers, last] = planOf('watershed').algorithm.pipeline.stages
  expect(first.outputNodeIds).toEqual(['opened'])
  expect(markers.inputNodeIds).toEqual(['opened'])
  expect(last.inputNodeIds).toEqual(['original', 'markers'])
})

test('分割滑动条只生成后端支持的整数阈值、奇数窗口与整数簇数', () => {
  for (const id of ['threshold', 'watershed', 'color_kmeans']) {
    for (const param of planOf(id).algorithm.parameters!) {
      if (param.type !== 'number' || param.id === 'seedRatio') continue
      expect(acceptsParameter(param, Number(param.default) + 0.5)).toBe(false)
      expect(param.constraints?.step).toBe(['blockSize', 'kernelSize'].includes(param.id) ? 2 : 1)
    }
  }
})
