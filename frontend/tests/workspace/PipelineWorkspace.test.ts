import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import SelectButton from 'primevue/selectbutton'
import Slider from 'primevue/slider'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Component } from 'vue'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import type { OperationCall, OperationImplementation } from '../../src/core/execution/contracts'
import type { Algorithm, DataNode, Edge } from '../../src/core/schema/pipeline'
import { createPipelineRegistry, type RuntimeRegistry } from '../../src/core/pipeline/registry'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import { gray, rgba } from '../../src/operations/opencv/definitions'
import MediaInput from '../../src/features/media-input/MediaInput.vue'
import PipelineWorkspace from '../../src/workspace/PipelineWorkspace.vue'
import { testCannyRegistry } from '../fixtures/canny'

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

function setup(registry: RuntimeRegistry<Component> = testCannyRegistry(), algorithmId = 'canny', categoryId = 'edge-detection') {
  const wrapper = mount(PipelineWorkspace, { props: { registry, algorithmId, categoryId, executorId: OPENCV_ENVIRONMENT.id },
    attachTo: document.body, global: { plugins: [PrimeVue], stubs: { teleport: true } } })
  const button = (label: string) => wrapper.get('button[aria-label="' + label + '"]')
  const select = async (label = '示例') => {
    if (!wrapper.findComponent(MediaInput).exists()) await button('选择素材').trigger('click')
    wrapper.getComponent(MediaInput).vm.$emit('select', { blob, label })
    await flushPromises()
  }
  const setLow = async (value: number) => {
    wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', value)
    await wrapper.vm.$nextTick()
  }
  return { wrapper, button, select, setLow }
}

test('滑动条和精确输入编辑同一个阈值，颜色与双阈值操作一致', async () => {
  const invoke = vi.fn(outputBlobs)
  const { wrapper, button, select, setLow } = setup(testCannyRegistry(canny, invoke))
  const run = button('运行全部')
  expect(run.attributes('disabled')).toBeDefined()
  await select()
  const slider = wrapper.getComponent(Slider)
  expect(slider.props()).toMatchObject({ min: 0, max: 255, step: 1 })
  slider.vm.$emit('update:modelValue', 80)
  await wrapper.vm.$nextTick()
  expect(wrapper.getComponent(InputNumber).props('modelValue')).toBe(80)
  await setLow(90)
  expect(slider.props('modelValue')).toBe(90)
  const color = wrapper.get('.operation-item:has([data-operation="classify-edges"])').attributes('style')
  expect(wrapper.get('.inspector-fields').attributes('style')).toBe(color)
  await run.trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.comparison img').map(item => item.attributes('alt'))).toEqual(['原图', '边缘图'])
  const classification = invoke.mock.calls.find(([call]) => call.outputs.has('classes'))?.[0]
  expect(classification?.parameters).toMatchObject({ low: 90, high: 150 })
  expect(invoke).toHaveBeenCalledTimes(7)
  await setLow(170)
  expect(button('运行全部').attributes('disabled')).toBeDefined()
  expect(wrapper.findAll('.comparison img')).toHaveLength(1)
  await button('重置参数').trigger('click')
  expect(wrapper.getComponent(InputNumber).props('modelValue')).toBe(50)
  expect(wrapper.findAll('.comparison img')).toHaveLength(1)
  wrapper.unmount()
})

test('真实节点展开并按输入输出端口直接选择两个预览对比', async () => {
  const invoke = vi.fn(outputBlobs)
  const { wrapper, button, select } = setup(testCannyRegistry(canny, invoke))
  await select()
  await button('运行全部').trigger('click')
  await flushPromises()
  await button('梯度幅值与方向').trigger('click')
  expect(wrapper.get('.step-detail').text()).toContain('输入 · gradient-x')
  expect(wrapper.get('.step-detail').text()).toContain('输出 · angle')
  expect(wrapper.get('.step-detail').text()).toContain('单位 °')
  expect(wrapper.find('.inspector-fields .katex').exists()).toBe(true)
  await wrapper.findAll('.step-detail button[aria-label="加入对比"]')[0].trigger('click')
  await wrapper.findAll('.step-detail button[aria-label="加入对比"]')[0].trigger('click')
  expect(wrapper.get('.step-detail h2').text()).toBe('节点对比')
  await flushPromises()
  expect(wrapper.findAll('.step-detail img')).toHaveLength(2)
  expect(invoke).toHaveBeenCalledTimes(7)
  wrapper.unmount()
})

test('输入就绪前停用运行，定义无效时显示原因，算法库失败可以重试', async () => {
  const invalid = setup(testCannyRegistry(), 'unknown')
  expect(invalid.wrapper.get('[role="alert"]').text()).toContain('unknown')
  expect(invalid.button('运行全部').attributes('disabled')).toBeDefined()
  invalid.wrapper.unmount()

  const invoke = vi.fn(outputBlobs).mockImplementationOnce(() => { throw new Error('无法加载 OpenCV.js，请重试') })
  const { wrapper, button, select } = setup(testCannyRegistry(canny, invoke))
  await select()
  await button('运行全部').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('无法加载 OpenCV.js')
  await button('运行全部').trigger('click')
  await flushPromises()
  expect(wrapper.find('.result-info').exists()).toBe(true)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  await select('另一张图')
  expect(wrapper.find('.result-info').exists()).toBe(false)
  wrapper.unmount()
})

function imageNode(id: string, label: string, schema: DataNode['schema']): DataNode {
  return { id, label, schema, renderers: [{ rendererId: 'image', source: 'actual', bindings: { image: id } }] }
}
function link(from: string, to: string, fromPort?: string, toPort?: string): Edge {
  return { id: from + ':' + to, from: { nodeId: from, portId: fromPort }, to: { nodeId: to, portId: toPort } }
}

const twoBlurs: Algorithm = {
  id: 'two-blurs', name: '两次平滑', version: '1.0.0', description: '', tags: [], defaultSampleIds: [],
  sampleContract: canny.sampleContract, sampleBindings: { image: 'source' },
  pipeline: {
    id: 'blur-twice', inputNodeIds: ['source'], outputNodeIds: ['second-image'],
    dataNodes: [
      imageNode('source', '输入', rgba), imageNode('mono', '灰度', gray),
      imageNode('first-image', '第一次产物', gray), imageNode('second-image', '第二次产物', gray),
    ],
    operationNodes: [
      { id: 'last', label: '后一次', operationId: 'gaussian', parameterOverrides: { kernel: 7 } },
      { id: 'convert', operationId: 'grayscale' },
      { id: 'first', label: '前一次', operationId: 'gaussian', parameterOverrides: { kernel: 3 } },
    ],
    edges: [
      link('source', 'convert', undefined, 'input'), link('convert', 'mono', 'gray'),
      link('mono', 'first', undefined, 'input'), link('first', 'first-image', 'smooth'),
      link('first-image', 'last', undefined, 'input'), link('last', 'second-image', 'smooth'),
    ],
    stages: [],
  },
}

test('同一工作台切换到双高斯，少量选项直接展开，逐步运行按真实依赖推进', async () => {
  const invoke = vi.fn(outputBlobs)
  const config = { ...pipelineRegistrations, algorithms: [canny, twoBlurs],
    categories: [...(pipelineRegistrations.categories ?? []), { id: 'filter', name: '滤波', sampleContract: canny.sampleContract,
      algorithmIds: [twoBlurs.id], semanticTags: [] }],
    executors: [...testCannyRegistry(canny, invoke).executors.values()],
  }
  const { wrapper, button, select } = setup(createPipelineRegistry(config))
  const algorithm = wrapper.findAll('[role="treeitem"]').find(item => item.text() === '两次平滑')!
  await algorithm.get('.p-tree-node-content').trigger('click')
  expect(wrapper.get('h1').text()).toBe('两次平滑')
  await select()
  await button('后一次').trigger('click')
  expect(invoke).not.toHaveBeenCalled()
  expect(wrapper.getComponent(SelectButton).props('options')).toEqual([3, 5, 7].map(value => ({ value, label: String(value) })))
  expect(wrapper.getComponent(SelectButton).props('modelValue')).toBe(7)
  const lastColor = wrapper.get('.inspector-fields').attributes('style')
  await button('单步运行').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('前一次')
  expect(invoke).not.toHaveBeenCalled()

  await button('灰度化').trigger('click')
  await button('单步运行').trigger('click')
  await flushPromises()
  expect(invoke).toHaveBeenCalledTimes(1)
  await button('前一次').trigger('click')
  expect(wrapper.get('.inspector-fields').attributes('style')).not.toBe(lastColor)
  wrapper.getComponent(SelectButton).vm.$emit('update:modelValue', 5)
  await wrapper.vm.$nextTick()
  expect(wrapper.getComponent(SelectButton).props('modelValue')).toBe(5)
  await button('后一次').trigger('click')
  expect(wrapper.getComponent(SelectButton).props('modelValue')).toBe(7)
  await button('运行全部').trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.comparison img').map(item => item.attributes('alt'))).toEqual(['输入', '第二次产物'])
  expect(invoke.mock.calls.flat().filter(call => 'kernel' in call.parameters).map(call => call.parameters.kernel)).toEqual([5, 7])
  wrapper.unmount()
})

test('桌面左右栏独立折叠，窄屏通过抽屉打开检查器', async () => {
  const { wrapper, button } = setup()
  await button('收起算法栏').trigger('click')
  expect(wrapper.find('.library-collapsed').exists()).toBe(true)
  expect(wrapper.find('.inspector-collapsed').exists()).toBe(false)
  await button('收起检查器').trigger('click')
  expect(wrapper.find('.inspector-collapsed').exists()).toBe(true)
  wrapper.unmount()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const narrow = setup()
  await narrow.wrapper.vm.$nextTick()
  expect(narrow.wrapper.find('.work-inspector').exists()).toBe(false)
  await narrow.button('检查器').trigger('click')
  expect(narrow.wrapper.findComponent(Slider).exists()).toBe(true)
  narrow.wrapper.unmount()
})

test('立即更新替换在飞运行，较早的结果无法发布', async () => {
  let finish!: (outputs: ReturnType<typeof outputBlobs>) => void
  let delayedCall!: OperationCall
  const invoke = vi.fn<OperationImplementation['invoke']>(outputBlobs).mockImplementationOnce(call => {
    delayedCall = call
    return new Promise(resolve => { finish = resolve })
  })
  const algorithm = { ...canny, parameters: canny.parameters?.map(spec => ({ ...spec, updatePolicy: 'immediate' as const })) }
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
  expect(invoke).toHaveBeenCalledTimes(8)
  wrapper.unmount()
})

test('防抖只提交最终有效参数，手动改动等待显式运行', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const invoke = vi.fn(outputBlobs)
  const algorithm = { ...canny, parameters: canny.parameters?.map(spec => ({
    ...spec, updatePolicy: spec.id === 'low' ? 'debounce' as const : 'manual' as const,
  })) }
  const { wrapper, button, select, setLow } = setup(testCannyRegistry(algorithm, invoke))
  try {
    await select()
    await setLow(60)
    await setLow(70)
    await vi.advanceTimersByTimeAsync(299)
    expect(invoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(invoke).toHaveBeenCalledTimes(7)
    await setLow(170)
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(7)
    wrapper.findAllComponents(InputNumber)[1].vm.$emit('update:modelValue', 200)
    await setLow(80)
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledTimes(7)
    await button('运行全部').trigger('click')
    await flushPromises()
    expect(invoke.mock.calls.at(-2)?.[0].parameters).toMatchObject({ low: 80, high: 200 })
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})

test('选择素材弹窗保留当前输入，明确取帧才替换并返回工具条焦点', async () => {
  const { wrapper, button, select } = setup()
  await select('保留图像')
  await button('选择素材').trigger('click')
  const media = wrapper.getComponent(MediaInput)
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, blob: async () => new Blob(['video'], { type: 'video/mp4' }),
  })))
  await media.get('button[aria-label="示例视频"]').trigger('click')
  await flushPromises()
  expect(media.find('video').exists()).toBe(true)
  expect(wrapper.get('.work-toolbar').text()).toContain('保留图像')
  const video = media.get('video')
  for (const [key, value] of Object.entries({ readyState: 4, paused: true, seeking: false, currentTime: 2.25, videoWidth: 640, videoHeight: 360 })) {
    Object.defineProperty(video.element, key, { value, writable: true, configurable: true })
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(blob))
  await video.trigger('seeked')
  await media.get('.frame-tools button').trigger('click')
  await flushPromises()
  expect(wrapper.findComponent(MediaInput).exists()).toBe(false)
  expect(wrapper.get('.work-toolbar').text()).toContain('示例视频')
  wrapper.findComponent({ name: 'Dialog' }).vm.$emit('after-hide')
  expect(document.activeElement).toBe(button('选择素材').element)
  wrapper.unmount()
})
