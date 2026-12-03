import { expect, test } from 'vitest'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { pipelineRegistrations as adapters } from '../../src/app/pipelineRegistry'
import { createPipelineRegistry } from '../../src/core/pipeline/registry'
import { bindSample } from '../../src/core/pipeline/resolve'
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
