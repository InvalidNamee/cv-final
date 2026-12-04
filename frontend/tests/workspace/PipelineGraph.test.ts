import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeEach, expect, test, vi } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { projectPipeline } from '../../src/core/pipeline/projection'
import type { PipelineProjection } from '../../src/core/pipeline/projection'
import PipelineGraph from '../../src/workspace/PipelineGraph.vue'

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
  const surface = () => wrapper.get('.canvas-surface')
  const view = () => ({ scale: Number(surface().attributes('data-scale')),
    x: Number(surface().attributes('data-offset-x')), y: Number(surface().attributes('data-offset-y')) })
  return { wrapper, projection, store, owner, view,
    close() { wrapper.unmount(); store.release(owner) },
  }
}

test('真实操作和数据节点均可选，具名端口与全部连线可辨认', async () => {
  const app = open('gabor-bank')
  try {
    const graph = app.projection.graph
    expect(app.wrapper.findAll('.canvas-edges g')).toHaveLength(graph.reduce((sum, op) => sum + op.inputs.length + op.outputs.length, 0))
    const operation = app.wrapper.get('[data-operation="gabor-energy"]')
    expect(operation.text()).toContain('response-3')
    await operation.trigger('click')
    await app.wrapper.get('[data-node="weights-0"]').trigger('click')
    expect(app.wrapper.emitted('select')).toEqual([['gabor-energy'], ['weights-0']])
    await app.wrapper.setProps({ selected: 'weights-0', cursor: 'gabor-energy' })
    expect(app.wrapper.get('[data-node="weights-0"]').attributes('aria-pressed')).toBe('true')
    expect(operation.text()).toContain('下一步')
    expect(app.wrapper.get('[data-node="weights-0"] [data-icon]').attributes('data-icon')).toBe('conv')
    expect(preview).not.toHaveBeenCalled()
  } finally { app.close() }
})

test('缩放和平移后保留视口，节点更新不重置，适应与复位可找回全部节点', async () => {
  const app = open()
  try {
    await nextTick()
    const initial = app.view()
    await app.wrapper.get('[aria-label="放大流程"]').trigger('click')
    expect(app.view().scale).toBeGreaterThan(initial.scale)
    const canvas = app.wrapper.get('.canvas-viewport')
    await canvas.trigger('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 20, clientY: 30 })
    const before = app.view()
    await canvas.trigger('pointermove', { pointerId: 1, clientX: 100, clientY: 70 })
    expect(app.view().x - before.x).toBe(80)
    expect(app.view().y - before.y).toBe(40)
    await canvas.trigger('pointerup', { pointerId: 1 })
    const moved = app.view()
    await app.wrapper.setProps({ selected: 'frequency', states: { 'gray-frequency': { status: 'succeeded' } } })
    expect(app.view()).toEqual(moved)
    expect(app.wrapper.get('.canvas-surface').attributes('style')).toContain('transform: translate')
    expect(app.wrapper.get('.canvas-edges').element.parentElement).toBe(app.wrapper.get('.canvas-surface').element)
    await app.wrapper.findAll('.canvas-tools button').find(button => button.text() === '适应全部')!.trigger('click')
    expect(app.view()).toEqual(initial)
    await app.wrapper.get('[aria-label="放大流程"]').trigger('click')
    await app.wrapper.findAll('.canvas-tools button').find(button => button.text() === '复位视图')!.trigger('click')
    expect(app.view()).toEqual(initial)
  } finally { app.close() }
})

test('滚轮以指针缩放且限制上限，换流程重新适应', async () => {
  const app = open()
  try {
    const before = app.view()
    await app.wrapper.get('.canvas-viewport').trigger('wheel', { deltaY: -100, clientX: 120, clientY: 80 })
    const after = app.view()
    expect((120 - after.x) / after.scale).toBeCloseTo((120 - before.x) / before.scale)
    expect((80 - after.y) / after.scale).toBeCloseTo((80 - before.y) / before.scale)
    await app.wrapper.get('.canvas-viewport').trigger('wheel', { deltaY: -100000, clientX: 120, clientY: 80 })
    expect(app.view().scale).toBe(2)
    await app.wrapper.setProps({ projection: projectPipeline(pipelineRegistry.resolve('color-space', 'opencv-wasm')) })
    await nextTick()
    expect(app.view().scale).toBeLessThan(2)
    expect(app.wrapper.get('output').text()).not.toBe('200%')
  } finally { app.close() }
})

test('触屏支持双指缩放和平移，拖动不会选择节点，手势只作用于画布', async () => {
  const app = open()
  try {
    const canvas = app.wrapper.get('.canvas-viewport')
    await canvas.trigger('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0, clientX: 50, clientY: 50 })
    await canvas.trigger('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0, clientX: 150, clientY: 50 })
    const before = app.view()
    await canvas.trigger('pointermove', { pointerId: 2, clientX: 250, clientY: 50 })
    expect(app.view().scale).toBeCloseTo(before.scale * 2)
    await canvas.trigger('pointerup', { pointerId: 1 })
    await canvas.trigger('pointerup', { pointerId: 2 })
    await app.wrapper.get('[data-node="original"]').trigger('click')
    expect(app.wrapper.emitted('select')).toBeUndefined()
    const event = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })
    document.body.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  } finally { app.close() }
})

test('画布键盘平移缩放复位，节点和控件按键不误触平移', async () => {
  const app = open()
  try {
    const canvas = app.wrapper.get('.canvas-viewport')
    const before = app.view()
    await canvas.trigger('keydown', { key: 'ArrowRight' })
    expect(app.view().x).toBe(before.x - 40)
    await canvas.trigger('keydown', { key: '+' })
    expect(app.view().scale).toBeGreaterThan(before.scale)
    await canvas.trigger('keydown', { key: '0' })
    expect(app.view()).toEqual(before)
    const node = app.wrapper.get('[data-node="frequency"]')
    expect(node.attributes('aria-label')).toBe('原图灰度频数')
    await node.trigger('keydown', { key: 'ArrowRight' })
    expect(app.view()).toEqual(before)
    await node.trigger('click')
    expect(app.wrapper.emitted('select')).toEqual([['frequency']])
    await app.wrapper.get('[aria-label="放大流程"]').trigger('keydown', { key: 'ArrowRight' })
    expect(app.view()).toEqual(before)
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
    const sentinel = app.store.put(app.owner, { schema: data.schema,
      value: { rows: 1, cols: 4, channels: () => 1, data32F: [-1, -1, 0, 0] } })
    await app.wrapper.setProps({ refs: { keypoints: sentinel } })
    expect(node.text()).toContain('有效空结果')
    const ready = app.store.put(app.owner, { schema: data.schema,
      value: { rows: 1, cols: 4, channels: () => 1, data32F: [12, 15, 31, 0] } })
    await app.wrapper.setProps({ refs: { keypoints: ready } })
    expect(node.text()).toContain('已就绪')
    await app.wrapper.setProps({ refs: {} })
    expect(node.text()).toContain('已失效')
    await app.wrapper.setProps({ states: { 'orb-detect': { status: 'failed', message: 'compute failed' } } })
    expect(node.text()).toContain('失败')
    expect(node.find('[data-icon="points"]').exists()).toBe(true)
    expect(preview).not.toHaveBeenCalled()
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
