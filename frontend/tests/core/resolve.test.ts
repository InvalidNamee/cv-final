import { expect, test } from 'vitest'
import { canny } from '../../src/algorithms/basic/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { createPipelineRegistry } from '../../src/core/registry/registry'
import { bindSample } from '../../src/core/compatibility/sample-validator'
import type { PipelineDefinition } from '../../src/core/schema/pipeline'
import { imageSample, testCannyRegistry } from '../fixtures/canny'

const graph = canny.pipeline
const withGraph = (delta: Partial<PipelineDefinition>) => ({ ...canny, pipeline: { ...graph, ...delta } })

test('Canny 定义通过校验并解析逐步执行的输入和输出', () => {
  const model = testCannyRegistry().resolve('canny', 'opencv-wasm')
  expect(model.sequence.slice(0, 2).map(op => op.node.id)).toEqual(['to-gray', 'smooth-image'])
  expect(model.operations.get('thin-edges')?.inputs.get('gradient-x')).toBe(model.operations.get('sobel-gradient')?.outputs.get('gradient-x'))
  expect(model.operations.get('link-edges')?.outputs.get('edges')?.id).toBe('edges')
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
  expect(() => resolve({ operationNodes: graph.operationNodes.map(node => node.id === 'classify-edges'
    ? { ...node, parameterOverrides: { low: 200 } } : node) })).toThrow('classify-edges/parameters')
  expect(() => resolve({ dataNodes: graph.dataNodes.map(node => node.id === 'original'
    ? { ...node, renderers: [{ rendererId: 'image', source: 'actual', bindings: { image: 'missing' } }] } : node) })).toThrow('rendererBindings/missing')
  expect(() => testCannyRegistry({ ...canny, sampleBindings: { image: 'gray' } }).resolve('canny', 'opencv-wasm')).toThrow('sampleBindings/image')
  expect(() => resolve({ stages: graph.stages.map((stage, i) => i === 0 ? { ...stage, previewNodeIds: ['missing-preview'] } : stage) })).toThrow('stages/preprocess/missing-preview')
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

test('图投影保留分支、汇合和多个具名端口的真实关系', async () => {
  const { branching, fixtureRegistry } = await import('../fixtures/runtime')
  const { projectPipeline } = await import('../../src/core/pipeline/projection')
  const projection = projectPipeline(fixtureRegistry().resolve(branching.id, 'fixture'))
  expect(projection.producers).toMatchObject({ a: 'z-split', b: 'z-split', left: 'd-left', right: 'c-right' })
  const join = projection.graph.find(op => op.id === 'a-join')!
  expect(join.inputs.map(({ port, data }) => [port, data.id])).toEqual([['left', 'left'], ['right', 'right'], ['other', 'b']])
  expect(projection.graph.find(op => op.id === 'z-split')?.outputs.map(output => output.port)).toEqual(['a', 'b'])
})

test('ProjectedStage 排除最终输出节点并计算跨边界输入输出与微缩拓扑', async () => {
  const { projectPipeline } = await import('../../src/core/pipeline/projection')
  const plan = testCannyRegistry().resolve('canny', 'opencv-wasm')
  const projection = projectPipeline(plan)

  expect(projection.stages.map(s => s.id)).toEqual(['preprocess', 'gradient', 'canny'])
  const preprocess = projection.stages[0]
  const gradient = projection.stages[1]
  const finalStage = projection.stages[2]

  // 最终输出节点 edges 必须排除在 internalDataNodeIds 之外，保留为独立输出节点
  expect(finalStage.internalDataNodeIds).not.toContain('edges')
  expect(finalStage.internalDataNodeIds).toEqual(expect.arrayContaining(['thinned', 'classes', 'component-labels']))
  expect(finalStage.outputNodeIds).toContain('edges')

  // preprocess 的外部输入是 original，产生 gray 与 smooth
  expect(preprocess.inputNodeIds).toEqual(['original'])
  expect(preprocess.internalDataNodeIds).not.toContain('original')
  expect(preprocess.internalDataNodeIds).toContain('smooth')
  // gradient 的外部输入 smooth 由 preprocess 产出，不能划入 gradient 内部
  expect(gradient.inputNodeIds).toContain('smooth')
  expect(gradient.internalDataNodeIds).not.toContain('smooth')

  // 微缩拓扑包含内部节点与内部边
  expect(finalStage.schematic.nodes.some(n => n.id === 'thin-edges' && n.kind === 'op')).toBe(true)
  expect(finalStage.schematic.nodes.some(n => n.id === 'thinned' && n.kind === 'data')).toBe(true)
  expect(finalStage.schematic.edges.some(e => e.from === 'thin-edges' && e.to === 'thinned')).toBe(true)
})

test('阶段校验拒绝遗漏输入输出、伪造依赖、外部预览和操作重复', () => {
  const [first, ...rest] = graph.stages
  const validate = (delta: Partial<typeof first>) => () =>
    testCannyRegistry(withGraph({ stages: [{ ...first, ...delta }, ...rest] })).resolve('canny', 'opencv-wasm')
  expect(validate({ inputNodeIds: [] })).toThrow('stages/preprocess/original')
  expect(validate({ outputNodeIds: [] })).toThrow('stages/preprocess/smooth')
  expect(validate({ inputNodeIds: ['original', 'edges'] })).toThrow('stages/preprocess/edges')
  expect(validate({ previewNodeIds: ['edges'] })).toThrow('stages/preprocess/edges')
  expect(validate({ dataNodeIds: ['edges'] })).toThrow('数据与本阶段无关')
  expect(validate({ steps: rest[0].steps })).toThrow('步骤引用了其他阶段的操作')
  expect(validate({ operationNodeIds: [...first.operationNodeIds, 'to-gray'] })).toThrow('操作已归属')
})

test('对比度调整的最终图在本阶段内复用，不能形成外部输入', async () => {
  const { pipelineRegistry } = await import('../../src/app/pipelineRegistry')
  const { projectPipeline } = await import('../../src/core/pipeline/projection')
  const stage = projectPipeline(pipelineRegistry.resolve('contrast-adjust', 'opencv-wasm')).stages[0]
  expect(stage.inputNodeIds).toEqual(['original'])
  expect(stage.outputNodeIds).toEqual(['adjusted'])
})
