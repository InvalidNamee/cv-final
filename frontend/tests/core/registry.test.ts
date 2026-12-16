import { expect, test } from 'vitest'
import { canny } from '../../src/algorithms/basic/canny'
import { basicCategory } from '../../src/categories/basic'
import { featureCategory } from '../../src/categories/feature'
import { detectionCategory } from '../../src/categories/detection'
import { segmentationCategory } from '../../src/categories/segmentation'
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
  expect(registry.compatibleAlgorithms(withRole, 'basic-image-processing')).toEqual([second])
  expect(registry.compatibleAlgorithms({ ...withRole, resources: [] }, 'basic-image-processing')).toEqual([])
  expect(bindSample(canny, withRole).get('original')?.id).toBe('file-1')
  expect(registry.resolve('canny', 'opencv-wasm').operations.get('to-gray')?.node.id).toBe('to-gray')
  expect(registry.controls.get('number')?.component).toBe(adapters.controls?.find(control => control.id === 'number')?.component)
})

test('拒绝重复注册和未注册的实现', () => {
  expect(() => createPipelineRegistry({ ...adapters, algorithms: [canny, canny] })).toThrow('重复注册')
  const registry = createPipelineRegistry({ ...adapters, algorithms: [canny], executors: [{ id: 'opencv-wasm', label: 'CPU', implementations: [] }] })
  expect(() => registry.resolve('canny', 'opencv-wasm')).toThrow('to-gray/implementation')
})

test('分类按二级小类组织，算法并集与小类归属一致', () => {
  const groups = (category: typeof basicCategory) => category.groups.map(group => [group.name, group.algorithmIds.length])
  expect(groups(basicCategory)).toEqual([
    ['表示与归一化', 3], ['平滑与增强', 5], ['滤波与边缘', 3], ['尺度与统计', 3],
  ])
  expect(groups(featureCategory)).toEqual([
    ['角点与局部特征', 4], ['纹理与梯度', 1], ['汇聚与聚类', 3], ['特征匹配与拼接', 2],
  ])
  expect(groups(detectionCategory)).toEqual([
    ['传统检测方法', 2], ['深度检测模型', 2],
  ])
  expect(groups(segmentationCategory)).toEqual([
    ['传统分割方法', 3], ['语义分割模型', 2],
  ])
  for (const category of [basicCategory, featureCategory, detectionCategory, segmentationCategory]) {
    expect(category.algorithmIds).toEqual([...new Set(category.groups.flatMap(group => group.algorithmIds))])
  }
  expect(adapters.categories?.map(category => category.id)).toEqual([
    'basic-image-processing', 'feature-extraction', 'image-classification', 'object-detection', 'image-segmentation',
  ])
})
