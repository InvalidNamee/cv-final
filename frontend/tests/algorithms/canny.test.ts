import { expect, test } from 'vitest'
import { canny, edgeDetectionCategory } from '../../src/algorithms/edge-detection/canny'
import { openCvOperations, edgeThresholds } from '../../src/operations/opencv/definitions'
import { createParameterStore } from '../../src/core/pipeline/parameters'
import { testCannyRegistry, imageSample } from '../fixtures/canny'

test('执行图引用有效端口，全部可执行步骤连接真实产物', () => {
  const graph = canny.pipeline
  const definitions = new Map(openCvOperations.map(op => [op.id, op]))
  const operations = new Map(graph.operationNodes.map(node => [node.id, definitions.get(node.operationId)!]))
  const data = new Map(graph.dataNodes.map(node => [node.id, node.schema]))
  expect(graph.operationNodes.map(node => node.operationId)).toEqual(['grayscale', 'gaussian', 'sobel', 'gradient-polar', 'nonmax', 'edge-threshold', 'edge-hysteresis'])
  for (const { from, to } of graph.edges) {
    if (from.portId) {
      expect(operations.get(from.nodeId)?.outputs.find(port => port.id === from.portId)?.schema).toEqual(data.get(to.nodeId))
    } else {
      expect(operations.get(to.nodeId)?.inputs.find(port => port.id === to.portId)?.schema).toEqual(data.get(from.nodeId))
    }
  }
  expect(canny.sampleContract.inputs).toMatchObject([{ name: 'image', schema: { type: 'image' }, minCount: 1, maxCount: 1 }])
  const sample = imageSample()
  expect(canny.sampleBindings[sample.resources[0].role!]).toBe(graph.inputNodeIds[0])
  expect(sample.resources[0].dataRef).toEqual({ id: 'image', storage: 'object-url', locator: 'blob:image' })
  expect(edgeDetectionCategory.algorithmIds).toEqual([canny.id])
  expect(openCvOperations.flatMap(operation => operation.implementations.map(spec => spec.executorId))).toEqual(Array(7).fill('opencv-wasm'))
  expect(graph.dataNodes.find(node => node.id === 'angle')?.renderers[0]).toMatchObject({ source: 'actual', unit: '°' })
  expect(graph.stages.flatMap(stage => stage.steps.map(step => step.id))).toEqual(
    ['grayscale', 'gaussian', 'sobel', 'polar', 'suppress', 'threshold', 'hysteresis'],
  )
})

test('阈值默认值和约束', () => {
  expect(edgeThresholds.map(p => p.default)).toEqual([50, 150])
  const store = createParameterStore(testCannyRegistry().resolve('canny', 'opencv-wasm'))
  store.set('low', 0)
  store.set('high', 255)
  expect(store.snapshot().parameters).toEqual({ low: 0, high: 255 })
  for (const [low, high] of [[null, 50], [50, 50], [150, 50], [1.2, 50], [-1, 50], [50, 256]]) {
    store.set('low', low)
    store.set('high', high)
    expect(() => store.snapshot()).toThrow('参数')
  }
})
