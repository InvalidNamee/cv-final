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
