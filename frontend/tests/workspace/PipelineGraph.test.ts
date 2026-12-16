import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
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

// ELK 布局为异步，等到节点出现后再断言
async function settleLayout(wrapper: { find: (selector: string) => { exists: () => boolean } }) {
  await vi.waitFor(() => expect(wrapper.find('[data-node]').exists()).toBe(true))
  await flushPromises()
}

async function open(id = 'histogram-equalization') {
  const store = createDataStore({ createObjectURL: () => 'blob:actual-preview', revokeObjectURL: vi.fn() })
  const owner = store.createOwner('graph-test')
  const projection = projectPipeline(pipelineRegistry.resolve(id, 'opencv-wasm'))
  const wrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection, registry: pipelineRegistry, store, refs: {} },
  })
  await settleLayout(wrapper)
  return { wrapper, projection, store, owner,
    close() { wrapper.unmount(); store.release(owner) },
  }
}

test('降级图的仿射矩阵与图像同向，复位后仍为三比二', async () => {
  const app = await open('geometric-normalize')
  try {
    await app.wrapper.get('[data-graph-action="toggle-orbit"]').trigger('click')
    await app.wrapper.get('[data-graph-action="reset-view"]').trigger('click')
    const face = app.wrapper.get('[data-node="transform"] .slab-plate.is-oblique').element as HTMLElement
    expect(parseFloat(face.style.width) / parseFloat(face.style.height)).toBeCloseTo(1.5)
    const style = (app.wrapper.get('[data-node="transform"]').element as HTMLElement).style
    const center = parseFloat(style.getPropertyValue('--body-center-y'))
    const caption = parseFloat(style.getPropertyValue('--caption-top'))
    expect(caption - center).toBeGreaterThan(32 + 96 * 0.12 / 0.64 / 2)
  } finally { app.close() }
})

test('ELK+3D 网络图呈紧凑层板与操作图标，默认锁定视角且提供可选 3D 视角调整与复位，保留真实正交 DAG 连线', async () => {
  const app = await open('gabor-bank')
  try {
    await flushPromises()
    const graph = app.projection.graph
    expect(app.wrapper.text()).not.toContain('适应全部')
    const orbitToggle = app.wrapper.get('[data-graph-action="toggle-orbit"]')
    expect(orbitToggle.attributes('aria-pressed')).toBe('false')
    expect(app.wrapper.find('[data-graph-action="reset-view"]').exists()).toBe(false)
    await orbitToggle.trigger('click')
    expect(orbitToggle.attributes('aria-pressed')).toBe('true')
    expect(app.wrapper.find('[data-graph-action="reset-view"]').exists()).toBe(true)
    await app.wrapper.get('[data-graph-action="reset-view"]').trigger('click')

    expect(app.wrapper.findAll('.diagram-edges g')).toHaveLength(graph.reduce((sum, op) => sum + op.inputs.length + op.outputs.length, 0))
    expect(app.wrapper.find('.diagram-edges [data-port="response-3"]').exists()).toBe(true)
    for (const path of app.wrapper.findAll('.diagram-edges g > path')) {
      expect(path.attributes('d')).toMatch(/^M [\d.-]+ [\d.-]+( L [\d.-]+ [\d.-]+)+$/)
    }
    expect(app.wrapper.findAll('[data-operation-bridge]').length).toBeGreaterThan(0)
    const incomingPaths = app.wrapper.findAll('.diagram-edges g[data-to^="op:"] > path')
    const outputPaths = app.wrapper.findAll('.diagram-edges g[data-to^="data:"] > path')
    expect(incomingPaths.length).toBeGreaterThan(0)
    expect(incomingPaths.every(path => path.attributes('marker-end') === undefined)).toBe(true)
    expect(outputPaths.every(path => path.attributes('marker-end')?.startsWith('url('))).toBe(true)

    const operation = app.wrapper.get('[data-operation="gabor-energy"]')
    expect(operation.find('.op-badge[data-op-icon="texture"]').exists()).toBe(true)
    expect(operation.find('.op-anchor-box.is-webgl-slot').exists()).toBe(false)
    expect(app.wrapper.get('.pipeline-webgl').classes()).toContain('is-hidden')
    expect(operation.element).toBeInstanceOf(HTMLButtonElement)
    expect((operation.element as HTMLElement).style.getPropertyValue('--body-center-y')).toMatch(/px$/)
    ;(operation.element as HTMLElement).focus()
    expect(document.activeElement).toBe(operation.element)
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

test('图像和一维序列使用相同斜切透视且节点支持原生按键焦点', async () => {
  const app = await open()
  try {
    const originalSlab = app.wrapper.get('[data-node="original"] .slab-plate')
    const frequencySlab = app.wrapper.get('[data-node="frequency"] .slab-plate')
    expect(originalSlab.classes()).toContain('is-oblique')
    expect(frequencySlab.classes()).toContain('is-oblique')
    const node = app.wrapper.get('button[data-node="frequency"]')
    expect(node.attributes('aria-label')).toBe('原图灰度频数')
    await node.trigger('click')
    expect(app.wrapper.emitted('select')).toEqual([['frequency']])
  } finally { app.close() }
})

test('语义图标独立表达待运行、就绪、失效、失败和有效空结果', async () => {
  const app = await open('orb')
  try {
    const node = app.wrapper.get('[data-node="keypoints"]')
    expect(node.get('.slab-plate').classes()).toContain('is-oblique')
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
  const app = await open('histogram-equalization')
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
    await vi.waitFor(() => expect(app.wrapper.get('[data-node="original"] .slab-plate').attributes('style')).toContain('width: 104px'))
    expect(app.wrapper.find(`[data-node="${freqNode.id}"] [data-mini-preview="hist"] rect`).exists()).toBe(true)
    expect(app.wrapper.find(`[data-node="${curveNode.id}"] [data-mini-preview="curve"] polyline`).exists()).toBe(true)
    const origStyle = app.wrapper.get('[data-node="original"] .slab-plate').attributes('style')
    expect(origStyle).toContain('width: 104px')
    expect(origStyle).toContain('height: 52px')
    expect(app.wrapper.find('[data-node="original"] figcaption').exists()).toBe(false)
    expect(app.wrapper.find('[data-node="original"] .preview p').exists()).toBe(false)
  } finally { app.close() }
})

test('卷积核权重就绪后在节点层板内展示热力图网格迷你预览', async () => {
  const app = await open('gabor-bank')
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
  const app = await open()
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
    await vi.waitFor(() => expect(app.wrapper.find('[data-node="unrecognized"]').exists()).toBe(true))
    expect(app.wrapper.get('[data-node="unrecognized"]').text()).toContain('待运行')
    expect(app.wrapper.get('[data-icon]').attributes('data-icon')).toBe('data')
  } finally { app.close() }
})

test('真实预览失败时显示明确错误而非用类型图标冒充成功预览', async () => {
  const app = await open('color-space')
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
  const app = await open('color-space')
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
  const cannyApp = await open('canny')
  try {
    expect(cannyApp.wrapper.findAll('[data-stage-box]')).toHaveLength(3)
    expect(cannyApp.wrapper.find('[data-stage-action="expand-all"]').attributes('disabled')).toBeDefined()
    expect(cannyApp.wrapper.find('[data-stage-action="collapse-all"]').attributes('disabled')).toBeUndefined()

    await cannyApp.wrapper.get('[data-stage-collapse="canny"]').trigger('click')
    expect(cannyApp.wrapper.emitted('toggle-stage')).toEqual([['canny']])

    await cannyApp.wrapper.setProps({ collapsedStages: new Set(['canny']) })
    // 新布局就绪前保持上一帧
    expect(cannyApp.wrapper.findAll('[data-stage-box]')).toHaveLength(3)
    await vi.waitFor(() => expect(cannyApp.wrapper.findAll('[data-stage-box]')).toHaveLength(2))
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

  const shortApp = await open('median-filter')
  try {
    expect(shortApp.wrapper.find('[data-stage-box]').exists()).toBe(false)
    expect(shortApp.wrapper.find('[data-node-kind="stage"]').exists()).toBe(false)
    expect(shortApp.wrapper.find('[data-stage-action="expand-all"]').exists()).toBe(false)
    expect(shortApp.wrapper.find('[data-stage-action="collapse-all"]').exists()).toBe(false)
  } finally { shortApp.close() }
})

test('深度学习网络展示折叠压合切片与绿色残差/拼接汇聚球，无 WebGL 环境平稳降级', async () => {
  const store = createDataStore()
  const owner = store.createOwner('deep-graph-test')
  const resProj = projectPipeline(pipelineRegistry.resolve('resnet18', 'python-backend'))
  const collapsed = new Set(resProj.stages.filter(s => s.id !== 'resnet-l2-b0').map(s => s.id))
  const resWrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection: resProj, registry: pipelineRegistry, store, refs: {}, collapsedStages: collapsed },
  })
  try {
    await settleLayout(resWrapper)
    expect(resWrapper.find('[data-stage-id="resnet-l1-b0"] .compressed-slice').exists()).toBe(true)
    expect(resWrapper.get('[data-operation="l2-b0-add"] [data-op-role="add"]').text()).toBe('+')
    expect(resWrapper.get('[data-operation="l2-b0-add"] .op-anchor-box').classes()).not.toContain('is-webgl-slot')
    expect(resWrapper.findAll('.diagram-edges g[data-to="op:l2-b0-add"] > path')).toHaveLength(2)
    expect(resWrapper.findAll('.diagram-edges g[data-to="op:l2-b0-add"] > path')
      .every(path => path.attributes('marker-end') === undefined)).toBe(true)
    expect(resWrapper.find('[data-operation-bridge="op:l2-b0-add"]').exists()).toBe(true)
    const add = resWrapper.get('button[data-operation="l2-b0-add"]')
    expect(add.attributes('aria-pressed')).toBe('false')
    await add.trigger('click')
    expect(resWrapper.emitted('select')).toEqual([['l2-b0-add']])
    await resWrapper.setProps({ selected: 'l2-b0-add' })
    expect(add.attributes('aria-pressed')).toBe('true')
    expect(resWrapper.get('[data-node="l2-b0-out-feat"]').text()).toContain('128×28×28')
    expect(resWrapper.findAll('.diagram-edges g > path').length).toBeGreaterThan(0)
  } finally {
    resWrapper.unmount()
    store.release(owner)
  }
})

test('无 WebGL 时拼接符号仍可见且四路输入汇入同一可选中算子', async () => {
  const store = createDataStore()
  const projection = projectPipeline(pipelineRegistry.resolve('googlenet', 'python-backend'))
  const wrapper = mount(PipelineGraph, {
    props: { projection, registry: pipelineRegistry, store, refs: {},
      collapsedStages: new Set(projection.stages.filter(stage => stage.id !== 'inception-3a').map(stage => stage.id)) },
  })
  try {
    await settleLayout(wrapper)
    const operation = wrapper.get('[data-operation="inc-3a-concat"]')
    expect(operation.get('[data-op-role="concat"]').text()).toBe('‖')
    expect(operation.get('.op-anchor-box').classes()).not.toContain('is-webgl-slot')
    expect(wrapper.get('.pipeline-webgl').classes()).toContain('is-hidden')
    expect(wrapper.findAll('.diagram-edges g[data-to="op:inc-3a-concat"]')).toHaveLength(4)
    await operation.trigger('click')
    expect(wrapper.emitted('select')).toEqual([['inc-3a-concat']])
    await wrapper.setProps({ selected: 'inc-3a-concat' })
    expect(operation.attributes('aria-pressed')).toBe('true')
  } finally { wrapper.unmount() }
})

test('布局就绪前画布为空，就绪后一次性出现全部节点', async () => {
  const store = createDataStore()
  const projection = projectPipeline(pipelineRegistry.resolve('histogram-equalization', 'opencv-wasm'))
  const wrapper = mount(PipelineGraph, { props: { projection, registry: pipelineRegistry, store, refs: {} } })
  try {
    expect(wrapper.find('[data-node]').exists()).toBe(false)
    expect(wrapper.get('.diagram-stage').classes()).not.toContain('is-ready')
    await settleLayout(wrapper)
    expect(wrapper.get('.diagram-stage').classes()).toContain('is-ready')
    expect(wrapper.find('.diagram-error').exists()).toBe(false)
  } finally { wrapper.unmount() }
})

test('产物尺寸连续变化时只触发一次有效布局更新，期间保持上一帧', async () => {
  const app = await open('histogram-equalization')
  try {
    const before = app.wrapper.get('[data-node="original"]').attributes('style')
    const image = app.store.put(app.owner, {
      schema: app.projection.inputs[0].schema, value: new Blob(['x']), metadata: { width: 800, height: 400 },
    })
    await app.wrapper.setProps({ refs: { original: image } })
    // 新布局就绪前不出现占位布局，节点保持原位置
    expect(app.wrapper.get('[data-node="original"]').attributes('style')).toBe(before)
    await vi.waitFor(
      () => expect(app.wrapper.get('[data-node="original"]').attributes('style')).not.toBe(before),
      { timeout: 3000 },
    )
  } finally { app.close() }
})

test('ELK 布局失败时回退为简化布局并提示', async () => {
  const elk = await import('../../src/workspace/pipeline/elkLayout')
  const spy = vi.spyOn(elk, 'computeElkLayout').mockRejectedValueOnce(new Error('elk failed'))
  const store = createDataStore()
  const projection = projectPipeline(pipelineRegistry.resolve('gaussian', 'opencv-wasm'))
  const wrapper = mount(PipelineGraph, { props: { projection, registry: pipelineRegistry, store, refs: {} } })
  try {
    await settleLayout(wrapper)
    expect(wrapper.get('.diagram-error').text()).toContain('布局失败')
    expect(wrapper.findAll('[data-node]').length).toBeGreaterThan(0)
  } finally { spy.mockRestore(); wrapper.unmount() }
})

function readLeft(wrapper: { get: (selector: string) => { attributes: (name: string) => string | undefined } }, selector: string) {
  const style = wrapper.get(selector).attributes('style') ?? ''
  const match = style.match(/left:\s*([\d.-]+)px/)
  return match ? Number(match[1]) : NaN
}

async function flushElkWithFakeTimers(predicate: () => boolean) {
  for (let i = 0; i < 40; i++) {
    await flushPromises()
    if (predicate()) return
    await vi.advanceTimersByTimeAsync(1)
  }
  await flushPromises()
}

test('展开模块时节点与模块框从旧布局平滑插值过渡到新布局并在结束后清理退场元素', async () => {
  vi.useFakeTimers()
  const store = createDataStore()
  const projection = projectPipeline(pipelineRegistry.resolve('resnet18', 'python-backend'))
  const allCollapsed = new Set(projection.stages.map(s => s.id))
  const wrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection, registry: pipelineRegistry, store, refs: {}, collapsedStages: allCollapsed },
  })
  try {
    await flushElkWithFakeTimers(() => wrapper.find('[data-node]').exists())
    const oldDownstreamLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')
    const cardLeft = readLeft(wrapper, '[data-node="stage:resnet-l2-b0"]')

    const nextCollapsed = new Set(allCollapsed)
    nextCollapsed.delete('resnet-l2-b0')
    await wrapper.setProps({ collapsedStages: nextCollapsed })
    await flushElkWithFakeTimers(() => wrapper.find('[data-node="l2-b0-conv1-feat"]').exists())
    await nextTick()

    // t ≈ 0 时退场卡片转为退出态，下游节点尚未右移到终态，且过渡期间舞台尺寸保持最大值不每帧重排
    const readStageWidth = () => {
      const m = (wrapper.get('.diagram-stage').attributes('style') ?? '').match(/width:\s*([\d.-]+)px/)
      return m ? Number(m[1]) : NaN
    }
    const transitionWidth = readStageWidth()
    expect(wrapper.find('[data-exiting-node="stage:resnet-l2-b0"]').exists()).toBe(true)
    expect(readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')).toBe(oldDownstreamLeft)

    await vi.advanceTimersByTimeAsync(140)
    await nextTick()
    expect(readStageWidth()).toBe(transitionWidth)
    const midDownstreamLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')
    const midChildLeft = readLeft(wrapper, '[data-node="l2-b0-conv1-feat"]')

    await vi.advanceTimersByTimeAsync(200)
    await nextTick()
    const finalDownstreamLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')
    const finalChildLeft = readLeft(wrapper, '[data-node="l2-b0-conv1-feat"]')
    expect(readStageWidth()).toBe(transitionWidth)

    expect(midDownstreamLeft).toBeGreaterThan(oldDownstreamLeft)
    expect(midDownstreamLeft).toBeLessThan(finalDownstreamLeft)
    expect(midChildLeft).toBeGreaterThan(Math.min(cardLeft, finalChildLeft))
    expect(midChildLeft).toBeLessThan(Math.max(cardLeft, finalChildLeft))
    expect(wrapper.find('[data-exiting-node]').exists()).toBe(false)
    expect(wrapper.find('[data-exiting-stage-box]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

test('开启减少动效后展开模块直接切换最终布局，不产生中间帧或退场节点', async () => {
  vi.useFakeTimers()
  document.documentElement.setAttribute('data-reduced-motion', '')
  const store = createDataStore()
  const projection = projectPipeline(pipelineRegistry.resolve('resnet18', 'python-backend'))
  const allCollapsed = new Set(projection.stages.map(s => s.id))
  const wrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection, registry: pipelineRegistry, store, refs: {}, collapsedStages: allCollapsed },
  })
  try {
    await flushElkWithFakeTimers(() => wrapper.find('[data-node]').exists())
    const oldDownstreamLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')
    const nextCollapsed = new Set(allCollapsed)
    nextCollapsed.delete('resnet-l2-b0')
    await wrapper.setProps({ collapsedStages: nextCollapsed })
    await flushElkWithFakeTimers(() => wrapper.find('[data-node="l2-b0-conv1-feat"]').exists())
    await nextTick()

    const immediateDownstreamLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')
    expect(immediateDownstreamLeft).toBeGreaterThan(oldDownstreamLeft)
    expect(wrapper.find('[data-exiting-node]').exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()
    expect(readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')).toBe(immediateDownstreamLeft)
  } finally {
    document.documentElement.removeAttribute('data-reduced-motion')
    wrapper.unmount()
    vi.useRealTimers()
  }
})

test('过渡过程中连续切换折叠与展开，从当前插值状态衔接且最终无残留节点', async () => {
  vi.useFakeTimers()
  const store = createDataStore()
  const projection = projectPipeline(pipelineRegistry.resolve('resnet18', 'python-backend'))
  const allCollapsed = new Set(projection.stages.map(s => s.id))
  const wrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection, registry: pipelineRegistry, store, refs: {}, collapsedStages: allCollapsed },
  })
  try {
    await flushElkWithFakeTimers(() => wrapper.find('[data-node]').exists())
    const collapsedDownstreamLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')

    const expanded = new Set(allCollapsed)
    expanded.delete('resnet-l2-b0')
    await wrapper.setProps({ collapsedStages: expanded })
    await flushElkWithFakeTimers(() => wrapper.find('[data-node="l2-b0-conv1-feat"]').exists())

    await vi.advanceTimersByTimeAsync(100)
    await nextTick()
    const interruptedLeft = readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')
    expect(interruptedLeft).toBeGreaterThan(collapsedDownstreamLeft)

    // 过渡中立即收起，逆向动画应从当前位置衔接而不是瞬间跳回
    await wrapper.setProps({ collapsedStages: allCollapsed })
    await flushElkWithFakeTimers(() => wrapper.find('[data-node="stage:resnet-l2-b0"]').exists())
    await nextTick()
    expect(readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')).toBeCloseTo(interruptedLeft, 1)

    await vi.advanceTimersByTimeAsync(350)
    await nextTick()
    expect(readLeft(wrapper, '[data-node="stage:resnet-l3-b0"]')).toBe(collapsedDownstreamLeft)
    expect(wrapper.find('[data-node="l2-b0-conv1-feat"]').exists()).toBe(false)
    expect(wrapper.find('[data-exiting-node]').exists()).toBe(false)
    expect(wrapper.find('[data-exiting-stage-box]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

test('深度分类全局特征、阈值来源多模式切换及非图像折叠阶段均展示真实数据预览', async () => {
  const store = createDataStore({ createObjectURL: () => 'blob:actual-preview', revokeObjectURL: vi.fn() })
  const owner = store.createOwner('preview-completeness')

  const resProj = projectPipeline(pipelineRegistry.resolve('resnet18', 'python-backend'))
  const resWrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection: resProj, registry: pipelineRegistry, store, refs: {} },
  })
  try {
    await settleLayout(resWrapper)
    const gfRef = store.put(owner, {
      schema: { type: 'classification-global-feature' },
      value: { l2Norm: 10, mean: 0.4, std: 0.2, activeRatio: 0.75, activationBins: [0.2, 0.9, 1.0, 0.3] },
    })
    const predRef = store.put(owner, {
      schema: { type: 'classification-predictions' },
      value: { predictions: [{ classIndex: 1, label: 'cat', labelZh: '猫', logit: 9, score: 0.91 }] },
    })
    await resWrapper.setProps({ refs: { 'global-feature': gfRef, predictions: predRef } })
    await flushPromises()
    expect(resWrapper.find('[data-node="global-feature"] [data-mini-preview="hist"] rect').exists()).toBe(true)
    expect(resWrapper.find('[data-node="predictions"] [data-mini-preview="ranked-bars"] rect').exists()).toBe(true)
  } finally {
    resWrapper.unmount()
  }

  const thProj = projectPipeline(pipelineRegistry.resolve('threshold', 'python-backend'))
  const thWrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection: thProj, registry: pipelineRegistry, store, refs: {} },
  })
  try {
    await settleLayout(thWrapper)
    const otsuRef = store.put(owner, {
      schema: { type: 'segmentation-artifact' },
      value: { kind: 'source', mode: 'otsu', threshold: 120, candidates: [{ threshold: 60, variance: 15 }, { threshold: 120, variance: 85 }] },
    })
    await thWrapper.setProps({ refs: { source: otsuRef } })
    await flushPromises()
    expect(thWrapper.find('[data-node="source"] [data-mini-preview="curve"] polyline').exists()).toBe(true)

    const adaptiveRef = store.put(owner, {
      schema: { type: 'segmentation-artifact' },
      value: { kind: 'source', mode: 'adaptive', thresholdMapBase64: 'iVBORw0KGgo=' },
    })
    await thWrapper.setProps({ refs: { source: adaptiveRef } })
    await flushPromises()
    expect(thWrapper.find('[data-node="source"] img').exists()).toBe(true)
    expect(thWrapper.find('[data-node="source"] [data-mini-preview]').exists()).toBe(false)
  } finally {
    thWrapper.unmount()
  }

  const ffProj = projectPipeline(pipelineRegistry.resolve('feature-fusion', 'opencv-wasm'))
  const ffWrapper = mount(PipelineGraph, {
    attachTo: document.body,
    props: { projection: ffProj, registry: pipelineRegistry, store, refs: {}, collapsedStages: new Set(['gray-branch']) },
  })
  try {
    await settleLayout(ffWrapper)
    const normRef = store.put(owner, {
      schema: { type: 'series', shape: [256], dtype: 'float32' },
      value: { rows: 256, cols: 1, channels: () => 1, data32F: Array.from({ length: 256 }, (_, i) => i + 1) },
    })
    await ffWrapper.setProps({ refs: { 'gray-normalized': normRef } })
    await flushPromises()
    expect(ffWrapper.find('[data-node="stage:gray-branch"] .stage-preview-grid [data-mini-preview="heatmap"]').exists()).toBe(true)
  } finally {
    ffWrapper.unmount()
    store.release(owner)
  }
})
