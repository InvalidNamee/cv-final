import { expect, test } from 'vitest'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { createPipelineRegistry } from '../../src/core/pipeline/registry'
import { bindSample } from '../../src/core/pipeline/resolve'
import type { PipelineDefinition } from '../../src/core/schema/pipeline'
import { imageSample, testCannyRegistry } from '../fixtures/canny'

const graph = canny.pipeline
const withGraph = (delta: Partial<PipelineDefinition>) => ({ ...canny, pipeline: { ...graph, ...delta } })

test('Canny 定义通过校验并解析正确的并行分支、输入和输出', () => {
  const model = testCannyRegistry().resolve('canny', 'opencv-wasm')
  expect(model.sequence.slice(0, 2).map(op => op.node.id)).toEqual(['to-gray', 'smooth-image'])
  expect(model.operations.get('preview-gradient')?.inputs.get('input')).toBe(model.operations.get('detect-edges')?.inputs.get('input'))
  expect(model.operations.get('detect-edges')?.outputs.get('edges')?.id).toBe('edges')
  const sample = imageSample()
  expect(bindSample(canny, sample).get('original')).toBe(sample.resources[0])
  expect(() => bindSample(canny, { ...sample, resources: [] })).toThrow('sample/image-sample/image')
})

test('无效定义会被拒绝并标出对应位置', () => {
  const [first] = graph.edges
  const resolve = (delta: Partial<PipelineDefinition>) => testCannyRegistry(withGraph(delta)).resolve('canny', 'opencv-wasm')
  expect(() => resolve({ dataNodes: [...graph.dataNodes, graph.dataNodes[0]] })).toThrow('dataNodes/original')
  expect(() => resolve({ edges: [{ ...first, from: { nodeId: 'missing' } }, ...graph.edges.slice(1)] })).toThrow(/edges\/original:to-gray\/missing/)
  expect(() => resolve({ edges: [{ ...first, to: { ...first.to, portId: 'missing' } }, ...graph.edges.slice(1)] })).toThrow('to-gray/missing')
  expect(() => resolve({ edges: [{ ...first, from: { nodeId: 'edges' } }, ...graph.edges.slice(1)] })).toThrow('输入端口数据类型不兼容')
  expect(() => resolve({ edges: graph.edges.slice(1) })).toThrow('to-gray/inputs/input')
  expect(() => resolve({ edges: graph.edges.map(edge => edge.id === 'gray:smooth-image'
    ? { ...edge, from: { nodeId: 'smooth' } } : edge) })).toThrow('循环依赖')
  expect(() => resolve({ operationNodes: graph.operationNodes.map(node => node.id === 'detect-edges'
    ? { ...node, parameterOverrides: { low: 200 } } : node) })).toThrow('detect-edges/parameters')
  expect(() => resolve({ dataNodes: graph.dataNodes.map(node => node.id === 'original'
    ? { ...node, renderers: [{ rendererId: 'image', source: 'actual', bindings: { image: 'missing' } }] } : node) })).toThrow('rendererBindings/missing')
  expect(() => testCannyRegistry({ ...canny, sampleBindings: { image: 'gray' } }).resolve('canny', 'opencv-wasm')).toThrow('sampleBindings/image')
  expect(() => createPipelineRegistry({ ...pipelineRegistrations, executors: [{ id: 'opencv-wasm', label: 'CPU', implementations: [] }] }).resolve('canny', 'opencv-wasm')).toThrow('to-gray/implementation')
})

test('从端口依赖编译乱序声明的分支与汇合', async () => {
  const { branching, fixtureRegistry } = await import('../fixtures/runtime')
  const plan = fixtureRegistry().resolve(branching.id, 'fixture')
  const id = (name: string) => plan.sequence.findIndex(operation => operation.node.id === name)
  expect(id('z-split')).toBeLessThan(id('d-left'))
  expect(id('z-split')).toBeLessThan(id('c-right'))
  expect(Math.max(id('c-right'), id('d-left'))).toBeLessThan(id('a-join'))
  expect(plan.operations.get('c-right')?.inputs.get('value')).toBe(plan.operations.get('d-left')?.inputs.get('value'))
  expect([...plan.operations.get('a-join')!.inputs].map(([port, node]) => [port, node.id])).toEqual(
    [['left', 'left'], ['right', 'right'], ['other', 'b']],
  )
  expect([...plan.operations.get('z-split')!.outputs.keys()]).toEqual(['a', 'b'])
})
