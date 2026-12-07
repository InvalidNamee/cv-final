import { expect, test } from 'vitest'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { testCannyRegistry } from '../fixtures/canny'
import { createParameterStore, formatTemplate, restoreParameterStore } from '../../src/core/parameters/parameter-store'
import { branching, fixtureRegistry, operations } from '../fixtures/runtime'

test('算法级阈值只更新绑定实例，快照与当前代码可以独立变化', () => {
  const model = testCannyRegistry().resolve('canny', 'opencv-wasm')
  const store = createParameterStore(model)
  expect(store.fields.map(({ spec }) => spec.id)).toEqual(['low', 'high'])
  expect(store.snapshot().operationParameters['classify-edges']).toMatchObject({ low: 50, high: 150 })
  store.set('low', 80)
  const run = store.snapshot()
  store.set('low', 95)
  expect(run.operationParameters['classify-edges'].low).toBe(80)
  expect(formatTemplate('Canny({low}, {high})', store.values('classify-edges'))).toBe('Canny(95, 150)')
  store.set('low', 160)
  expect(() => store.snapshot()).toThrow('classify-edges')
  expect(() => createParameterStore({ ...model, algorithm: { ...canny, parameterBindings: {
    low: [{ operationNodeId: 'classify-edges', parameterId: 'missing' }],
  } } })).toThrow('parameterBindings/low')
})

test('六选项字符串参数按实例保存到快照', () => {
  const choices = ['Roberts', 'Prewitt', 'Sobel', 'Laplacian', 'Kirsch', 'LoG']
  const definitions = operations.map(operation => operation.id === 'repeat' ? {
    ...operation,
    parameters: [{ id: 'edgeKernel', label: '边缘核', type: 'string', default: 'Sobel',
      constraints: { choices }, control: { controlId: 'select' } }],
  } : operation)
  const registry = fixtureRegistry({}, branching, definitions, [{ id: 'select', component: 'select' }])
  const store = createParameterStore(registry.resolve(branching.id, 'fixture'))
  store.set('edgeKernel', 'Kirsch', 'd-left')
  const snapshot = store.snapshot()
  expect(snapshot.operationParameters['d-left'].edgeKernel).toBe('Kirsch')
  expect(snapshot.operationParameters['c-right'].edgeKernel).toBe('Sobel')
  store.set('edgeKernel', '未知', 'd-left')
  expect(() => store.snapshot()).toThrow('d-left')
})

test('同一算子的两个实例独立应用默认值、覆盖和手动编辑', () => {
  const definitions = operations.map(operation => operation.id === 'repeat' ? {
    ...operation, parameters: [{ id: 'factor', label: '倍数', type: 'number', default: 2, control: { controlId: 'number' } }],
  } : operation)
  const algorithm = { ...branching, pipeline: { ...branching.pipeline, operationNodes: branching.pipeline.operationNodes.map(node =>
    node.id === 'd-left' ? { ...node, parameterOverrides: { factor: 4 } } : node) } }
  const registry = fixtureRegistry({}, algorithm, definitions, [{ id: 'number', component: 'numeric' }])
  const store = createParameterStore(registry.resolve(algorithm.id, 'fixture'))
  expect(store.value('factor', 'd-left')).toBe(4)
  expect(store.value('factor', 'c-right')).toBe(2)
  store.set('factor', 5, 'd-left')
  const snapshot = store.snapshot()
  expect(snapshot.operationParameters['d-left'].factor).toBe(5)
  expect(snapshot.operationParameters['c-right'].factor).toBe(2)
  const { store: restored } = restoreParameterStore(registry.resolve(algorithm.id, 'fixture'), snapshot)
  expect(restored.value('factor', 'd-left')).toBe(5)
  expect(restored.value('factor', 'c-right')).toBe(2)
})
