import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defineComponent, h, type Component } from 'vue'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import type { OperationCall } from '../../src/core/execution/contracts'
import type { DataStore } from '../../src/core/data/store'
import type { DataRef } from '../../src/core/schema/data'
import type { Algorithm, DataNode, Edge } from '../../src/core/schema/pipeline'
import { createPipelineRegistry, type RuntimeRegistry } from '../../src/core/pipeline/registry'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'

import { gray, rgba } from '../../src/operations/opencv/definitions'
import MediaInput from '../../src/features/media-input/MediaInput.vue'
import PipelineWorkspace from '../../src/workspace/PipelineWorkspace.vue'
import { fakeOpenCv, testCannyRegistry } from '../fixtures/canny'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))
const blob = new Blob(['image'], { type: 'image/png' })
const outputBlobs = (call: OperationCall) => Object.fromEntries([...call.outputs].map(([port, node]) =>
  [port, { schema: node.schema, value: new Blob([port], { type: 'image/png' }) }]))

beforeEach(() => {
  let id = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:preview-' + id++)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function setup(registry: RuntimeRegistry<Component> = testCannyRegistry(), algorithmId = 'canny') {
  const wrapper = mount(PipelineWorkspace, { props: { registry, algorithmId, executorId: OPENCV_ENVIRONMENT.id },
    attachTo: document.body, global: { plugins: [PrimeVue] } })
  const button = (label: string) => wrapper.findAll('button').find(item => item.text() === label)!
  const select = async (label = '示例') => {
    wrapper.getComponent(MediaInput).vm.$emit('select', { blob, label })
    await wrapper.vm.$nextTick()
  }
  const setLow = async (value: number) => {
    wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', value)
    await wrapper.vm.$nextTick()
  }
  return { wrapper, button, select, setLow }
}

test('校验阈值、复用输入并显示实际产物及运行参数', async () => {
  const invoke = vi.fn(outputBlobs)
  const { wrapper, button, select, setLow } = setup(testCannyRegistry(canny, invoke))
  const run = button('运行 Canny')
  expect(run.attributes('disabled')).toBeDefined()
  await select()
  await run.trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.comparison img').map(item => item.attributes('alt'))).toEqual(['原图', '边缘图'])
  await button('灰度化').trigger('click')
  await flushPromises()
  expect(button('灰度化').attributes('aria-pressed')).toBe('true')
  expect(wrapper.get('.step-detail img').attributes('alt')).toBe('灰度图')
  expect(wrapper.get('.step-detail figcaption').text()).toContain('实际产物')
  await setLow(170)
  expect(run.attributes('disabled')).toBeDefined()
  expect(wrapper.findAll('.comparison img')).toHaveLength(1)
  await setLow(80)
  await run.trigger('click')
  await flushPromises()
  const calls = invoke.mock.calls.flat()
  const detection = calls.filter(call => call.outputs.has('edges')).at(-1)
  const grayscale = calls.filter(call => call.outputs.has('gray')).at(-1)
  expect(detection?.parameters).toMatchObject({ low: 80, high: 150 })
  expect(grayscale?.read(grayscale.inputs.input).value).toBe(blob)
  expect(wrapper.get('.result-info').text()).toMatch(/低阈值\s+80/)
  wrapper.unmount()
})

test('流程定义无效时指出原因并停用运行按钮', () => {
  const { wrapper, button } = setup(testCannyRegistry(), 'unknown')
  expect(wrapper.get('[role="alert"]').text()).toContain('unknown')
  expect(button('运行').attributes('disabled')).toBeDefined()
  wrapper.unmount()
})

test('加载失败可重试，替换输入作废上一次结果', async () => {
  const invoke = vi.fn(outputBlobs).mockImplementationOnce(() => { throw new Error('无法加载 OpenCV.js，请重试') })
  const { wrapper, button, select } = setup(testCannyRegistry(canny, invoke))
  await select()
  await button('运行 Canny').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('无法加载 OpenCV.js')
  await button('运行 Canny').trigger('click')
  await flushPromises()
  expect(wrapper.find('.result-info').exists()).toBe(true)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  await select('另一张图')
  expect(wrapper.find('.result-info').exists()).toBe(false)
  wrapper.unmount()
})

test('切换兼容渲染器时读取同一个运行产物，无需重跑', async () => {
  const invoke = vi.fn(outputBlobs)
  const algorithm: Algorithm = {
    ...canny,
    pipeline: {
      ...canny.pipeline,
      dataNodes: canny.pipeline.dataNodes.map(node => node.id === 'edges'
        ? { ...node, renderers: [...node.renderers, { rendererId: 'text', source: 'actual', bindings: { image: 'edges' } }] }
        : node),
    },
  }
  const textRenderer = defineComponent({
    props: ['bindings', 'store'],
    setup: (props: { bindings?: Record<string, DataRef>; store?: DataStore }) => () => {
      const ref = props.bindings?.image
      return h('span', ref ? '载入 ' + (props.store?.read(ref).value as Blob).size + ' 字节' : '等待结果')
    },
  })
  const executor = testCannyRegistry(algorithm, invoke).executors.get(OPENCV_ENVIRONMENT.id)!
  const registry = createPipelineRegistry({
    ...pipelineRegistrations, algorithms: [algorithm], executors: [executor],
    renderers: [...(pipelineRegistrations.renderers ?? []), {
      component: textRenderer,
      definition: { id: 'text', name: '大小', component: 'text', supportedSchemas: [{ type: 'image' }] },
    }],
  })
  const { wrapper, button, select } = setup(registry)
  await select()
  await button('运行 Canny').trigger('click')
  await flushPromises()
  await wrapper.get('.comparison select').setValue('text')
  expect(wrapper.get('.comparison').text()).toContain('载入 5 字节')
  expect(invoke).toHaveBeenCalledTimes(4)
  wrapper.unmount()
})

function imageNode(id: string, label: string, schema: DataNode['schema']): DataNode {
  return { id, label, schema, renderers: [{ rendererId: 'image', source: 'actual', bindings: { image: id } }] }
}

function link(from: string, to: string, fromPort?: string, toPort?: string): Edge {
  return { id: from + ':' + to, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } }
}

test('仅注入第二份定义，两个已有高斯实例在同一工作区调参并按依赖运行', async () => {
  const second: Algorithm = {
    id: 'two-blurs', name: '两次平滑', version: '1.0.0', description: '', tags: [], defaultSampleIds: [],
    sampleContract: canny.sampleContract, sampleBindings: { image: 'source' },
    pipeline: {
      id: 'blur-twice', inputNodeIds: ['source'], outputNodeIds: ['second-image'],
      dataNodes: [
        imageNode('source', '输入', rgba), imageNode('mono', '灰度', gray),
        imageNode('first-image', '第一次产物', gray), imageNode('second-image', '第二次产物', gray),
      ],
      operationNodes: [
        { id: 'last', operationId: 'gaussian', parameterOverrides: { kernel: 7 } },
        { id: 'convert', operationId: 'grayscale' },
        { id: 'first', operationId: 'gaussian', parameterOverrides: { kernel: 3 } },
      ],
      edges: [
        link('source', 'convert', undefined, 'input'), link('convert', 'mono', 'gray'),
        link('mono', 'first', undefined, 'input'), link('first', 'first-image', 'smooth'),
        link('first-image', 'last', undefined, 'input'), link('last', 'second-image', 'smooth'),
      ],
      stages: [{
        id: 'blur', name: '平滑', inputNodeIds: ['source'], outputNodeIds: ['second-image'],
        dataNodeIds: ['source', 'mono', 'first-image', 'second-image'], operationNodeIds: ['last', 'convert', 'first'], children: [],
        steps: [
          { id: 'last-result', label: '后一次', operationNodeId: 'last', dataNodeIds: ['second-image'] },
          { id: 'first-result', label: '前一次', operationNodeId: 'first', dataNodeIds: ['first-image'] },
        ],
      }],
    },
  }
  const fake = fakeOpenCv()
  vi.mocked(loadOpenCv).mockResolvedValue({ cv: fake.cv as unknown as OpenCv })
  vi.stubGlobal('createImageBitmap', async () => ({ width: 4, height: 3, close: vi.fn() }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(), getImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(blob))
  const registry = createPipelineRegistry({ ...pipelineRegistrations, categories: [], algorithms: [second] })
  const { wrapper, button, select } = setup(registry, second.id)
  expect(wrapper.findAll('.pipeline button').map(item => item.text())).toEqual(['后一次', '前一次'])
  expect(wrapper.get('.step-detail code').text()).toContain('Size(7, 7)')
  await button('前一次').trigger('click')
  const field = wrapper.findAllComponents(InputNumber).find(item => item.props('inputId') === 'two-blurs-first-kernel')!
  field.vm.$emit('update:modelValue', 5)
  await wrapper.vm.$nextTick()
  expect(wrapper.get('.step-detail code').text()).toContain('Size(5, 5)')
  await select()
  await button('运行').trigger('click')
  await flushPromises()
  expect(fake.cv.GaussianBlur.mock.calls.map(args => args[2])).toMatchObject([{ width: 5 }, { width: 7 }])
  expect(wrapper.findAll('.comparison img').map(item => item.attributes('alt'))).toEqual(['输入', '第二次产物'])
  expect(wrapper.get('.result-info').text()).toMatch(/平滑核\s+5/)
  wrapper.unmount()
})

test('以当前素材展示梯度教学预览，原理网格和代码可以独立查看', async () => {
  const { wrapper, button, select, setLow } = setup()
  await select()
  await button('运行 Canny').trigger('click')
  await flushPromises()
  await button('Sobel 梯度').trigger('click')
  await flushPromises()
  expect(wrapper.get('.step-detail').text()).toContain('梯度教学预览')
  expect(wrapper.findAll('.step-detail img').map(image => image.attributes('alt'))).toEqual(
    ['横向梯度', '纵向梯度', '梯度幅值', '梯度方向'],
  )
  expect(wrapper.find('.step-detail .katex').exists()).toBe(true)
  expect(wrapper.get('.step-detail').text()).toContain('0°–360°')
  expect(wrapper.get('.step-detail').text()).toContain('单位 °')
  expect(wrapper.get('.step-detail').text()).toContain('取绝对值')
  await button('非极大值抑制').trigger('click')
  expect(wrapper.get('.principle').text()).toContain('原理示意')
  expect(wrapper.findAll('.principle table')).toHaveLength(2)
  await button('双阈值分类').trigger('click')
  expect(wrapper.findAll('.cell[data-state="weak"]')).toHaveLength(2)
  await button('滞后连接').trigger('click')
  expect(wrapper.get('.cell[data-state="kept"]').text()).toBe('100保留')
  expect(wrapper.get('.cell[data-state="discarded"]').text()).toBe('90丢弃')
  await button('边缘图').trigger('click')
  await setLow(85)
  expect(wrapper.get('.step-detail code').text()).toBe('cv.Canny(smooth, edges, 85, 150, 3, true)')
  wrapper.unmount()
})

test('立即和防抖策略只提交有效参数，并等待未提交的手动修改', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const invoke = vi.fn(outputBlobs)
  const algorithm = {
    ...canny,
    parameters: canny.parameters?.map(spec => ({ ...spec, updatePolicy: spec.id === 'low' ? 'debounce' as const : 'manual' as const })),
  }
  const { wrapper, button, select, setLow } = setup(testCannyRegistry(algorithm, invoke))
  try {
    await select()
    await setLow(60)
    await setLow(70)
    await vi.advanceTimersByTimeAsync(299)
    expect(invoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(invoke).toHaveBeenCalledTimes(4)
    expect(invoke.mock.calls.filter(([call]) => call.outputs.has('edges')).at(-1)?.[0].parameters.low).toBe(70)

    await setLow(160)
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(4)
    wrapper.findAllComponents(InputNumber)[1].vm.$emit('update:modelValue', 200)
    await setLow(80)
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(4)
    await button('运行 Canny').trigger('click')
    await flushPromises()
    expect(invoke.mock.calls.filter(([call]) => call.outputs.has('edges')).at(-1)?.[0].parameters).toMatchObject({ low: 80, high: 200 })

    await setLow(90)
    await select('另一素材')
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(8)
    await setLow(95)
    await button('运行 Canny').trigger('click')
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(12)
    expect(invoke.mock.calls.filter(([call]) => call.outputs.has('edges')).at(-1)?.[0].parameters.low).toBe(95)
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

test('立即更新替换在飞运行，较早的结果无法发布', async () => {
  let finish!: (outputs: ReturnType<typeof outputBlobs>) => void
  let delayedCall!: OperationCall
  const invoke = vi.fn<import('../../src/core/execution/contracts').OperationImplementation['invoke']>(outputBlobs).mockImplementationOnce(call => {
    delayedCall = call
    return new Promise(resolve => { finish = resolve })
  })
  const algorithm = {
    ...canny,
    parameters: canny.parameters?.map(spec => ({ ...spec, updatePolicy: 'immediate' as const })),
  }
  const { wrapper, select, setLow } = setup(testCannyRegistry(algorithm, invoke))
  await select()
  await setLow(60)
  expect(invoke).toHaveBeenCalledOnce()
  await setLow(70)
  await flushPromises()
  expect(delayedCall.signal.aborted).toBe(true)
  finish(outputBlobs(delayedCall))
  await flushPromises()
  expect(wrapper.get('.result-info').text()).toMatch(/低阈值\s+70/)
  expect(invoke).toHaveBeenCalledTimes(5)
  wrapper.unmount()
})
