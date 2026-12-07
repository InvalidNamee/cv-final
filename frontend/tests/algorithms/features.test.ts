import { expect, test } from 'vitest'
import { featureExperiments } from '../../src/algorithms/featureExperiments'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'

test.each(featureExperiments.map(algorithm => [algorithm.id]))('%s 定义可解析', id => {
  const plan = pipelineRegistry.resolve(id, 'opencv-wasm')
  expect(plan.algorithm.id).toBe(id)
  expect(plan.sequence.length).toBeGreaterThan(0)
  expect(plan.steps.length).toBeGreaterThan(0)
})

test('特征分类覆盖新实验和共享 FAST', () => {
  const category = pipelineRegistry.categories.get('feature-extraction')!
  const ids = new Set(category.algorithmIds)
  for (const algorithm of featureExperiments) expect(ids.has(algorithm.id)).toBe(true)
  expect(ids.has('fast-corners')).toBe(true)
  expect(category.groups.map(group => group.name)).toEqual(['角点与局部特征', '纹理与梯度', '汇聚与聚类'])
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
  expect(gaborProj.stages).toHaveLength(1)
  expect(gaborProj.stages[0]).toMatchObject({
    id: 'gabor-filter-bank',
    name: '四方向 Gabor 滤波组',
    collapsible: true,
    defaultCollapsed: true,
    previewNodeIds: ['response-0', 'response-1', 'response-2', 'response-3'],
  })

  const fusionProj = projectPipeline(pipelineRegistry.resolve('feature-fusion', 'opencv-wasm'))
  expect(fusionProj.stages.map(s => [s.id, s.collapsible, s.defaultCollapsed])).toEqual([
    ['gray-branch', true, false],
    ['gradient-branch', true, true],
  ])

  const histProj = projectPipeline(pipelineRegistry.resolve('histogram-equalization', 'opencv-wasm'))
  expect(histProj.stages).toHaveLength(1)
  expect(histProj.stages[0]).toMatchObject({
    id: 'histogram-mapping',
    name: '直方图统计与映射构造',
    collapsible: true,
    defaultCollapsed: true,
    previewNodeIds: ['lookup'],
  })
  expect(histProj.stages[0].internalDataNodeIds).not.toContain('equalized')

  const collapsibleIds = new Set(['canny', 'gabor-bank', 'feature-fusion', 'histogram-equalization'])
  const allIds = [...new Set([...pipelineRegistry.categories.values()].flatMap(c => c.algorithmIds))]
  for (const shortId of allIds.filter(id => !collapsibleIds.has(id))) {
    const shortProj = projectPipeline(pipelineRegistry.resolve(shortId, 'opencv-wasm'))
    expect(shortProj.stages.some(s => s.collapsible)).toBe(false)
  }
})
