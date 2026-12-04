import { expect, test } from 'vitest'
import { basicExperiments } from '../../src/algorithms/basicExperiments'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'

test.each(basicExperiments.map(algorithm => [algorithm.id]))('%s 定义可解析', id => {
  const plan = pipelineRegistry.resolve(id, 'opencv-wasm')
  expect(plan.algorithm.id).toBe(id)
  expect(plan.sequence.length).toBeGreaterThan(0)
  expect(plan.steps.length).toBeGreaterThan(0)
})

test('基础分类覆盖新的基础实验和共享经典实验', () => {
  const category = pipelineRegistry.categories.get('basic-image-processing')!
  const ids = new Set(category.algorithmIds)
  for (const algorithm of basicExperiments) expect(ids.has(algorithm.id)).toBe(true)
  for (const id of ['gaussian', 'histogram-equalization', 'preset-convolution', 'canny']) expect(ids.has(id)).toBe(true)
  expect(category.groups.map(group => group.name)).toEqual(['表示与归一化', '平滑与增强', '滤波与边缘', '尺度与统计'])
})
