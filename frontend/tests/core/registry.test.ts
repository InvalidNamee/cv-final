import { expect, test } from 'vitest'
import { classicExperiments } from '../../src/algorithms/classicExperiments'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { basicCategory } from '../../src/categories/basic'
import { classicCategory } from '../../src/categories/classic'
import { featureCategory } from '../../src/categories/feature'
import { pipelineRegistrations as adapters } from '../../src/app/pipelineRegistry'
import { createPipelineRegistry } from '../../src/core/registry/registry'
import { bindSample } from '../../src/core/compatibility/sample-validator'
import { imageSample } from '../fixtures/canny'

const withRole = imageSample()

test('按版本查询注册项，并通过素材角色和兼容性索引找到流程', () => {
  const second = { ...canny, version: '4.0.0' }
  const registry = createPipelineRegistry({ ...adapters, algorithms: [canny, second], categories: adapters.categories })
  expect(registry.algorithm('canny')).toBe(second)
  expect(registry.algorithm('canny', canny.version)).toBe(canny)
  expect(registry.compatibleAlgorithms(withRole, 'edge-detection')).toEqual([second])
  expect(registry.compatibleAlgorithms({ ...withRole, resources: [] }, 'edge-detection')).toEqual([])
  expect(bindSample(canny, withRole).get('original')?.id).toBe('file-1')
  expect(registry.resolve('canny', 'opencv-wasm').operations.get('to-gray')?.node.id).toBe('to-gray')
  expect(registry.controls.get('number')?.component).toBe(adapters.controls?.[0].component)
})

test('拒绝重复注册和未注册的实现', () => {
  expect(() => createPipelineRegistry({ ...adapters, algorithms: [canny, canny] })).toThrow('重复注册')
  const registry = createPipelineRegistry({ ...adapters, algorithms: [canny], executors: [{ id: 'opencv-wasm', label: 'CPU', implementations: [] }] })
  expect(() => registry.resolve('canny', 'opencv-wasm')).toThrow('to-gray/implementation')
})

test('分类按二级小类组织，算法并集与小类归属一致', () => {
  const groups = (category: typeof classicCategory) => category.groups.map(group => [group.name, group.algorithmIds.length])
  expect(groups(classicCategory)).toEqual([['经典图像处理', classicExperiments.length]])
  expect(groups(basicCategory)).toEqual([
    ['表示与归一化', 3], ['平滑与增强', 5], ['滤波与边缘', 3], ['尺度与统计', 3],
  ])
  expect(groups(featureCategory)).toEqual([
    ['角点与局部特征', 3], ['纹理与梯度', 1], ['汇聚与聚类', 3],
  ])
  for (const category of [classicCategory, basicCategory, featureCategory]) {
    expect(category.algorithmIds).toEqual([...new Set(category.groups.flatMap(group => group.algorithmIds))])
  }
  expect(adapters.categories?.map(category => category.id)).toEqual([
    'edge-detection', 'basic-image-processing', 'feature-extraction',
  ])
})
