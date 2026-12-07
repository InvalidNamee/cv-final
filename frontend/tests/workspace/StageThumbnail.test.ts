import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, test, vi } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { buildStageSchematic } from '../../src/workspace/pipeline/stageSchematic'
import StageThumbnail from '../../src/workspace/pipeline/StageThumbnail.vue'

const preview = vi.hoisted(() => vi.fn())
vi.mock('../../src/executors/opencv/operations', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/executors/opencv/operations')>(),
  renderImagePreview: preview,
}))

beforeEach(() => {
  preview.mockReset().mockResolvedValue({ blob: new Blob(['preview']), schema: { type: 'encoded-image' } })
})

test('stageSchematic 生成串行与四路并行微缩拓扑', () => {
  const cannyProj = projectPipeline(pipelineRegistry.resolve('canny', 'opencv-wasm'))
  const preprocessSchematic = buildStageSchematic(cannyProj.stages.find(s => s.id === 'preprocess')!)
  expect(preprocessSchematic.pattern).toBe('serial')
  expect(preprocessSchematic.nodes.length).toBeGreaterThanOrEqual(4)

  const gaborProj = projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm'))
  const gaborSchematic = buildStageSchematic(gaborProj.stages[0])
  expect(gaborSchematic.pattern).toBe('parallel')
  expect(gaborSchematic.branchCount).toBe(4)
  expect(gaborSchematic.nodes.some(n => n.kind === 'op')).toBe(true)
  expect(gaborSchematic.edges.length).toBeGreaterThanOrEqual(8)
})

test('gabor-bank 运行前展示 4 路并行 SVG 示意，运行后渲染 2x2 四格预览图', async () => {
  const store = createDataStore({ createObjectURL: () => 'blob:gabor-resp', revokeObjectURL: vi.fn() })
  const owner = store.createOwner('thumb-gabor')
  const projection = projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm'))
  const stage = projection.stages[0]

  const wrapper = mount(StageThumbnail, {
    props: { stage, projection, registry: pipelineRegistry, store, refs: {} },
  })
  expect(wrapper.find('[data-stage-thumb="schematic"]').exists()).toBe(true)
  expect(wrapper.get('[data-stage-thumb="schematic"]').attributes('data-schematic-pattern')).toBe('parallel')

  const refs: Record<string, ReturnType<typeof store.put>> = {}
  for (let i = 0; i < 4; i++) {
    const dataNode = projection.graph.flatMap(op => op.outputs).find(o => o.data.id === `response-${i}`)!.data
    refs[`response-${i}`] = store.put(owner, { schema: dataNode.schema, value: new Blob([`resp-${i}`]) })
  }
  await wrapper.setProps({ refs })
  await flushPromises()

  const mosaic = wrapper.get('[data-stage-thumb="mosaic"]')
  expect(mosaic.findAll('.mosaic-cell')).toHaveLength(4)
  expect(mosaic.findAll('img')).toHaveLength(4)

  wrapper.unmount()
  store.release(owner)
})

test('canny 预处理阶段运行后渲染平滑图铺满缩略图，直方图构造阶段渲染曲线迷你预览', async () => {
  const store = createDataStore({ createObjectURL: () => 'blob:canny-smooth', revokeObjectURL: vi.fn() })
  const owner = store.createOwner('thumb-canny')
  const cannyProj = projectPipeline(pipelineRegistry.resolve('canny', 'opencv-wasm'))
  const preprocess = cannyProj.stages.find(s => s.id === 'preprocess')!
  const smoothNode = cannyProj.graph.flatMap(op => op.outputs).find(o => o.data.id === 'smooth')!.data
  const smoothRef = store.put(owner, { schema: smoothNode.schema, value: new Blob(['smooth']) })

  const cannyThumb = mount(StageThumbnail, {
    props: { stage: preprocess, projection: cannyProj, registry: pipelineRegistry, store, refs: { smooth: smoothRef } },
  })
  await flushPromises()
  expect(cannyThumb.get('[data-stage-thumb="image"]').find('img').attributes('src')).toBe('blob:canny-smooth')

  const histProj = projectPipeline(pipelineRegistry.resolve('histogram-equalization', 'opencv-wasm'))
  const mappingStage = histProj.stages[0]
  const lookupNode = histProj.graph.flatMap(op => op.outputs).find(o => o.data.id === 'lookup')!.data
  const lookupRef = store.put(owner, {
    schema: lookupNode.schema,
    value: { rows: 256, cols: 1, channels: () => 1, data: Array.from({ length: 256 }, (_, i) => i) },
  })
  const histThumb = mount(StageThumbnail, {
    props: { stage: mappingStage, projection: histProj, registry: pipelineRegistry, store, refs: { lookup: lookupRef } },
  })
  await flushPromises()
  expect(histThumb.find('[data-stage-thumb="mini"] [data-mini-preview="curve"]').exists()).toBe(true)

  cannyThumb.unmount()
  histThumb.unmount()
  store.release(owner)
})
