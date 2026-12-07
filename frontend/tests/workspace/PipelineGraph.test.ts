import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, test, vi } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { projectPipeline } from '../../src/core/pipeline/projection'
import type { PipelineProjection } from '../../src/core/pipeline/projection'
import PipelineGraph from '../../src/workspace/pipeline/PipelineGraph.vue'
import { pipelineIcon } from '../../src/workspace/pipeline/pipelineIcons'

const preview = vi.hoisted(() => vi.fn())
vi.mock('../../src/executors/opencv/operations', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/executors/opencv/operations')>(), renderImagePreview: preview,
}))
beforeEach(() => {
  preview.mockReset().mockResolvedValue({ blob: new Blob(['preview']), schema: { type: 'encoded-image' } })
})

function open(id = 'histogram-equalization') {
  const store = createDataStore({ createObjectURL: () => 'blob:actual-preview', revokeObjectURL: vi.fn() })
  const owner = store.createOwner('graph-test')
  const projection = projectPipeline(pipelineRegistry.resolve(id, 'opencv-wasm'))
  const wrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection, registry: pipelineRegistry, store, refs: {} },
  })
  return { wrapper, projection, store, owner,
    close() { wrapper.unmount(); store.release(owner) },
  }
}

test('论文风格网络图呈紧凑层板与操作图标，不渲染缩放/平移/复位控件且保留真实 DAG 连线', async () => {
  const app = open('gabor-bank')
  try {
    const graph = app.projection.graph
    expect(app.wrapper.find('.canvas-tools').exists()).toBe(false)
    expect(app.wrapper.text()).not.toContain('适应全部')
    expect(app.wrapper.text()).not.toContain('复位视图')
    expect(app.wrapper.findAll('.diagram-edges g')).toHaveLength(graph.reduce((sum, op) => sum + op.inputs.length + op.outputs.length, 0))
    expect(app.wrapper.find('.diagram-edges [data-port="response-3"]').exists()).toBe(true)
    for (const path of app.wrapper.findAll('.diagram-edges g > path')) {
      expect(path.attributes('d')).toMatch(/^M [\d.-]+ [\d.-]+( L [\d.-]+ [\d.-]+)+$/)
    }

    const operation = app.wrapper.get('[data-operation="gabor-energy"]')
    expect(operation.find('.op-badge[data-op-icon="texture"]').exists()).toBe(true)
    await operation.trigger('click')
    await app.wrapper.get('[data-node="weights-0"]').trigger('click')
    expect(app.wrapper.emitted('select')).toEqual([['gabor-energy'], ['weights-0']])
    await app.wrapper.setProps({ selected: 'weights-0', cursor: 'gabor-energy' })
    expect(app.wrapper.get('[data-node="weights-0"]').attributes('aria-pressed')).toBe('true')
    expect(operation.text()).toContain('下一步')
    expect(app.wrapper.get('[data-node="weights-0"] .slab-plate').classes()).toContain('is-oblique')
    expect(app.wrapper.get('[data-node="weights-0"] [data-icon]').attributes('data-icon')).toBe('conv')
    expect(preview).not.toHaveBeenCalled()
  } finally { app.close() }
})

test('空间层板使用斜切透视样式，一维序列使用正向紧凑卡片且节点支持原生按键焦点', async () => {
  const app = open()
  try {
    const originalSlab = app.wrapper.get('[data-node="original"] .slab-plate')
    const frequencySlab = app.wrapper.get('[data-node="frequency"] .slab-plate')
    expect(originalSlab.classes()).toContain('is-oblique')
    expect(frequencySlab.classes()).not.toContain('is-oblique')
    const node = app.wrapper.get('button[data-node="frequency"]')
    expect(node.attributes('aria-label')).toBe('原图灰度频数')
    await node.trigger('click')
    expect(app.wrapper.emitted('select')).toEqual([['frequency']])
  } finally { app.close() }
})

test('语义图标独立表达待运行、就绪、失效、失败和有效空结果', async () => {
  const app = open('orb')
  try {
    const node = app.wrapper.get('[data-node="keypoints"]')
    expect(node.get('[data-icon]').attributes('data-icon')).toBe('points')
    expect(node.text()).toContain('待运行')
    const data = app.projection.graph.flatMap(op => op.outputs).find(output => output.data.id === 'keypoints')!.data
    const empty = app.store.put(app.owner, { schema: data.schema, value: { rows: 0, cols: 4 } })
    await app.wrapper.setProps({ refs: { keypoints: empty } })
    expect(node.text()).toContain('有效空结果')
    expect(node.find('[data-icon="points"]').exists()).toBe(true)
    const sentinel = app.store.put(app.owner, { schema: data.schema,
      value: { rows: 1, cols: 4, channels: () => 1, data32F: [-1, -1, 0, 0] } })
    await app.wrapper.setProps({ refs: { keypoints: sentinel } })
    expect(node.text()).toContain('有效空结果')
    expect(node.find('[data-icon="points"]').exists()).toBe(true)
    const ready = app.store.put(app.owner, { schema: data.schema,
      value: { rows: 1, cols: 4, channels: () => 1, data32F: [12, 15, 31, 0] } })
    await app.wrapper.setProps({ refs: { keypoints: ready } })
    expect(node.text()).toContain('已就绪')
    expect(node.find('[data-mini-preview="scatter"] circle').exists()).toBe(true)
    await app.wrapper.setProps({ refs: {} })
    expect(node.text()).toContain('已失效')
    expect(node.find('[data-icon="points"]').exists()).toBe(true)
    await app.wrapper.setProps({ states: { 'orb-detect': { status: 'failed', message: 'compute failed' } } })
    expect(node.text()).toContain('失败')
    expect(node.find('[data-icon="points"]').exists()).toBe(true)
    expect(preview).not.toHaveBeenCalled()
  } finally { app.close() }
})

test('直方图、累计曲线与卷积核权重在就绪后在节点层板内直接展示迷你数据预览，图片自适应比例', async () => {
  const app = open('histogram-equalization')
  try {
    const allOutputs = app.projection.graph.flatMap(op => op.outputs).map(output => output.data)
    const freqNode = allOutputs.find(data => pipelineIcon(data) === 'hist')!
    const curveNode = allOutputs.find(data => pipelineIcon(data) === 'curve')!
    const freqValues = Array.from({ length: 256 }, (_, i) => i % 20)
    const curveValues = Array.from({ length: 256 }, (_, i) => i * 4)
    const freqRef = app.store.put(app.owner, {
      schema: freqNode.schema,
      value: { rows: 256, cols: 1, channels: () => 1, data: freqValues, data32S: freqValues, data32F: freqValues, data64F: freqValues },
    })
    const curveRef = app.store.put(app.owner, {
      schema: curveNode.schema,
      value: { rows: 256, cols: 1, channels: () => 1, data: curveValues, data32S: curveValues, data32F: curveValues, data64F: curveValues },
    })
    const wideImage = app.store.put(app.owner, {
      schema: app.projection.inputs[0].schema,
      value: new Blob(['wide']),
      metadata: { width: 800, height: 400 },
    })
    await app.wrapper.setProps({ refs: { original: wideImage, [freqNode.id]: freqRef, [curveNode.id]: curveRef } })
    await flushPromises()
    expect(app.wrapper.find(`[data-node="${freqNode.id}"] [data-mini-preview="hist"] rect`).exists()).toBe(true)
    expect(app.wrapper.find(`[data-node="${curveNode.id}"] [data-mini-preview="curve"] polyline`).exists()).toBe(true)
    const origStyle = app.wrapper.get('[data-node="original"] .slab-plate').attributes('style')
    expect(origStyle).toContain('width: 112px')
    expect(origStyle).toContain('height: 56px')
    expect(app.wrapper.find('[data-node="original"] figcaption').exists()).toBe(false)
    expect(app.wrapper.find('[data-node="original"] .preview p').exists()).toBe(false)
  } finally { app.close() }
})

test('卷积核权重就绪后在节点层板内展示热力图网格迷你预览', async () => {
  const app = open('gabor-bank')
  try {
    const wNode = app.projection.graph.flatMap(op => op.inputs).find(input => input.data.id === 'weights-0')?.data
      ?? app.projection.graph.flatMap(op => op.outputs).find(output => output.data.id === 'weights-0')!.data
    const kernelRef = app.store.put(app.owner, {
      schema: wNode.schema,
      value: { rows: 5, cols: 5, channels: () => 1, data32F: Array.from({ length: 25 }, (_, i) => i - 12) },
    })
    await app.wrapper.setProps({ refs: { 'weights-0': kernelRef } })
    expect(app.wrapper.find('[data-node="weights-0"] [data-mini-preview="heatmap"] rect').exists()).toBe(true)
  } finally { app.close() }
})

test('hist 图标与通用兜底保留名称及状态，有真实图像预览时优先使用实际缩略图', async () => {
  const app = open()
  try {
    expect(app.wrapper.get('[data-node="frequency"] [data-icon]').attributes('data-icon')).toBe('hist')
    const image = app.store.put(app.owner, { schema: app.projection.inputs[0].schema, value: new Blob(['image']) })
    await app.wrapper.setProps({ refs: { original: image } })
    await flushPromises()
    const node = app.wrapper.get('[data-node="original"]')
    expect(node.get('img').attributes('src')).toBe('blob:actual-preview')
    expect(node.find('[data-icon]').exists()).toBe(false)
    const unknown = { id: 'unrecognized', label: '未知产物', schema: { type: 'unrecognized' }, renderers: [] }
    const projection: PipelineProjection = { ...app.projection, graph: [], inputs: [unknown], outputs: [], producers: {}, steps: [] }
    await app.wrapper.setProps({ projection, refs: {} })
    expect(app.wrapper.get('[data-node="unrecognized"]').text()).toContain('待运行')
    expect(app.wrapper.get('[data-icon]').attributes('data-icon')).toBe('data')
  } finally { app.close() }
})

test('真实预览失败时显示明确错误而非用类型图标冒充成功预览', async () => {
  const app = open('color-space')
  try {
    preview.mockRejectedValueOnce(new Error('preview unavailable'))
    const image = app.store.put(app.owner, { schema: app.projection.inputs[0].schema, value: new Blob(['image']) })
    await app.wrapper.setProps({ refs: { original: image } })
    await flushPromises()
    const node = app.wrapper.get('[data-node="original"]')
    expect(node.text()).toContain('无法显示节点预览')
    expect(node.find('[data-icon]').exists()).toBe(false)
    expect(node.find('img').exists()).toBe(false)
  } finally { app.close() }
})

test('浏览器解码预览图片失败时显示错误，替换素材后可重新加载', async () => {
  const app = open('color-space')
  try {
    const schema = app.projection.inputs[0].schema
    const first = app.store.put(app.owner, { schema, value: new Blob(['broken image']) })
    await app.wrapper.setProps({ refs: { original: first } })
    await flushPromises()
    const node = app.wrapper.get('[data-node="original"]')
    await node.get('img').trigger('error')
    expect(node.find('img').exists()).toBe(false)
    expect(node.text()).toContain('无法显示节点预览')
    expect(node.find('[data-icon]').exists()).toBe(false)
    const next = app.store.put(app.owner, { schema, value: new Blob(['replacement image']) })
    await app.wrapper.setProps({ refs: { original: next } })
    await flushPromises()
    expect(node.find('img').exists()).toBe(true)
    expect(node.text()).not.toContain('无法显示节点预览')
  } finally { app.close() }
})

test('可折叠模块展示强调色分组框/叠层卡片与批量切换，保持最终输出独立；短流程无折叠 Chrome', async () => {
  const cannyApp = open('canny')
  try {
    expect(cannyApp.wrapper.findAll('[data-stage-box]')).toHaveLength(3)
    expect(cannyApp.wrapper.find('[data-stage-action="expand-all"]').attributes('disabled')).toBeDefined()
    expect(cannyApp.wrapper.find('[data-stage-action="collapse-all"]').attributes('disabled')).toBeUndefined()

    await cannyApp.wrapper.get('[data-stage-collapse="canny"]').trigger('click')
    expect(cannyApp.wrapper.emitted('toggle-stage')).toEqual([['canny']])

    await cannyApp.wrapper.setProps({ collapsedStages: new Set(['canny']) })
    expect(cannyApp.wrapper.findAll('[data-stage-box]')).toHaveLength(2)
    const stageCard = cannyApp.wrapper.get('[data-stage-id="canny"]')
    expect(stageCard.attributes('data-node-kind')).toBe('stage')
    expect(stageCard.text()).toContain('模块 · 3 步')
    // 最终输出 edges 保留为独立数据节点
    expect(cannyApp.wrapper.find('[data-node="edges"]').exists()).toBe(true)
    // 内部节点被吸收隐藏
    expect(cannyApp.wrapper.find('[data-node="thinned"]').exists()).toBe(false)

    await stageCard.trigger('dblclick')
    expect(cannyApp.wrapper.emitted('toggle-stage')).toEqual([['canny'], ['canny']])
    await cannyApp.wrapper.get('[data-stage-expand="canny"]').trigger('click')
    expect(cannyApp.wrapper.emitted('toggle-stage')).toHaveLength(3)

    await cannyApp.wrapper.get('[data-stage-action="collapse-all"]').trigger('click')
    expect(cannyApp.wrapper.emitted('collapse-all')).toHaveLength(1)
    await cannyApp.wrapper.get('[data-stage-action="expand-all"]').trigger('click')
    expect(cannyApp.wrapper.emitted('expand-all')).toHaveLength(1)
  } finally { cannyApp.close() }

  const shortApp = open('gaussian')
  try {
    expect(shortApp.wrapper.find('[data-stage-box]').exists()).toBe(false)
    expect(shortApp.wrapper.find('[data-node-kind="stage"]').exists()).toBe(false)
    expect(shortApp.wrapper.find('[data-stage-action="expand-all"]').exists()).toBe(false)
    expect(shortApp.wrapper.find('[data-stage-action="collapse-all"]').exists()).toBe(false)
  } finally { shortApp.close() }
})
