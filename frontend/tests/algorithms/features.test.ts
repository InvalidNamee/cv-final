import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { expect, test } from 'vitest'
import { featureExperiments } from '../../src/algorithms/features'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'

test.each(featureExperiments.map(algorithm => [algorithm.id, algorithm.executorId ?? 'opencv-wasm']))('%s 定义可解析', (id, executor) => {
  const plan = pipelineRegistry.resolve(id, executor)
  expect(plan.algorithm.id).toBe(id)
  expect(plan.sequence.length).toBeGreaterThan(0)
})

test('特征分类覆盖新实验和共享 FAST', () => {
  const category = pipelineRegistry.categories.get('feature-extraction')!
  const ids = new Set(category.algorithmIds)
  for (const algorithm of featureExperiments) expect(ids.has(algorithm.id)).toBe(true)
  expect(ids.has('fast-corners')).toBe(true)
  expect(ids.has('sift')).toBe(true)
  expect(category.groups.map(group => group.name)).toEqual(['角点与局部特征', '纹理与梯度', '汇聚与聚类', '特征匹配与拼接'])
  expect(category.groups[0].algorithmIds).toEqual(['harris', 'fast-corners', 'sift', 'orb'])
})

test('四个多步骤典型实验的阶段划分与默认折叠配置正确，短流程保持无折叠', async () => {
  const { projectPipeline } = await import('../../src/core/pipeline/projection')

  const cannyProj = projectPipeline(pipelineRegistry.resolve('canny', 'opencv-wasm'))
  expect(cannyProj.stages.map(s => [s.id, s.collapsible, s.defaultCollapsed])).toEqual([
    ['preprocess', true, false],
    ['gradient', true, false],
    ['canny', true, false],
  ])

  const gaborProj = projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm'))
  expect(gaborProj.stages.map(s => s.defaultCollapsed)).toEqual([false, true, true, true])
  for (const [i, stage] of gaborProj.stages.entries()) {
    expect(stage.name).toContain(i * 45 + '°')
    expect(stage.operationNodeIds).toEqual(['gabor-kernel-' + i, 'gabor-filter-' + i])
    expect(stage.previewNodeIds).toEqual(['response-' + i])
  }
  expect(gaborProj.graph.find(op => op.id === 'gabor-energy')!.inputs.map(input => input.data.id))
    .toEqual(['response-0', 'response-1', 'response-2', 'response-3'])

  const fusionProj = projectPipeline(pipelineRegistry.resolve('feature-fusion', 'opencv-wasm'))
  expect(fusionProj.stages.map(s => [s.id, s.collapsible, s.defaultCollapsed])).toEqual([
    ['gray-branch', true, false],
    ['gradient-branch', true, false],
  ])

  const histProj = projectPipeline(pipelineRegistry.resolve('histogram-equalization', 'opencv-wasm'))
  expect(histProj.stages).toHaveLength(2)
  expect(histProj.stages[0]).toMatchObject({
    id: 'histogram-mapping',
    name: '直方图统计与映射构造',
    collapsible: true,
    defaultCollapsed: false,
    previewNodeIds: ['lookup'],
  })
  expect(histProj.stages[0].internalDataNodeIds).not.toContain('equalized')

  expect(histProj.stages[1].inputNodeIds).toEqual(['gray', 'lookup'])
  expect(histProj.stages[1].outputNodeIds).toEqual(['equalized'])
})

test('拼接公共画布来自两幅图和内点，匹配独立运行无需融合', () => {
  const stitch = pipelineRegistry.resolve('feature-stitch', 'python-backend')
  expect([...stitch.operations.get('perspective-warp')!.inputs.keys()]).toEqual(['imageA', 'imageB', 'inliers'])
  expect([...stitch.operations.get('blend-panorama')!.inputs.keys()]).toEqual(['imageA', 'warped-b'])
  expect(pipelineRegistry.resolve('feature-match', 'python-backend').sequence).toHaveLength(3)
})

test('四方向的角度和标签一致，单方向增强保留角度控件', () => {
  const store = createParameterStore(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm'))
  for (const [i, theta] of [0, 45, 90, 135].entries()) {
    expect(store.value('theta', 'gabor-kernel-' + i)).toBe(theta)
  }
  expect(store.fields.some(f => f.spec.id === 'theta')).toBe(false)
  expect(createParameterStore(pipelineRegistry.resolve('gabor-enhancement', 'opencv-wasm'))
    .fields.some(f => f.spec.id === 'theta')).toBe(true)
})
