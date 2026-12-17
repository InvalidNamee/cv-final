import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import SelectButton from 'primevue/selectbutton'
import Slider from 'primevue/slider'
import Tree from 'primevue/tree'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Component } from 'vue'
import { canny } from '../../src/algorithms/basic/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import type { OperationCall, OperationImplementation } from '../../src/core/execution/contracts'
import type { Algorithm, DataNode, Edge } from '../../src/core/schema/pipeline'
import { defineCategory } from '../../src/core/schema/sample'
import { createPipelineRegistry, type RuntimeRegistry } from '../../src/core/registry/registry'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import { gray, rgba } from '../../src/operations/opencv/definitions'
import MediaInput from '../../src/samples/ui/MediaInput.vue'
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

function setup(registry: RuntimeRegistry<Component> = testCannyRegistry(), algorithmId = 'canny', categoryId = 'basic-image-processing') {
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

test('全局控件的滑动条和精确输入编辑同一阈值，提交值绑定到双阈值操作', async () => {
  const invoke = vi.fn(outputBlobs)
  const { wrapper, button, select, setLow } = setup(testCannyRegistry(canny, invoke))
  const run = button('运行全部')
  expect(run.attributes('disabled')).toBeDefined()
  await select()
  const slider = wrapper.getComponent(Slider)
  expect(wrapper.get('.global-controls').findAllComponents(InputNumber)).toHaveLength(2)
  expect(wrapper.get('.global-controls').findAll('.field-header label').map(label => label.text())).toEqual(['低阈值', '高阈值'])
  expect(wrapper.get('.global-controls .field-header').findComponent(InputNumber).exists()).toBe(true)
  expect(slider.props()).toMatchObject({ min: 0, max: 255, step: 1 })
  slider.vm.$emit('update:modelValue', 80)
  await wrapper.vm.$nextTick()
  expect(wrapper.getComponent(InputNumber).props('modelValue')).toBe(80)
  await setLow(90)
  expect(slider.props('modelValue')).toBe(90)
  await vi.waitFor(() => expect(wrapper.find('button[aria-label="灰度化"]').exists()).toBe(true))
  await button('灰度化').trigger('click')
  expect(wrapper.getComponent(InputNumber).props('modelValue')).toBe(90)
  expect(wrapper.get('.global-controls').findAllComponents(InputNumber)).toHaveLength(2)
  await run.trigger('click')
  await flushPromises()
  expect(wrapper.find('.comparison').exists()).toBe(false)
  expect(wrapper.get('.pipeline [data-node="original"] img').attributes('alt')).toBe('原图')
  expect(wrapper.get('.pipeline [data-node="edges"] img').attributes('alt')).toBe('边缘图')
  const classification = invoke.mock.calls.find(([call]) => call.outputs.has('classes'))?.[0]
  expect(classification?.parameters).toMatchObject({ low: 90, high: 150 })
  expect(invoke).toHaveBeenCalledTimes(7)
  await setLow(170)
  expect(button('运行全部').attributes('disabled')).toBeDefined()
  expect(wrapper.findAll('.pipeline img')).toHaveLength(1)
  await button('重置参数').trigger('click')
  expect(wrapper.getComponent(InputNumber).props('modelValue')).toBe(50)
  expect(wrapper.findAll('.pipeline img')).toHaveLength(1)
  wrapper.unmount()
})

test('节点详情在画布下方呈现端口和讲解，标题区展示简介与彩色输入输出标签，右栏只保留控件与工具条单处执行环境', async () => {
  const invoke = vi.fn(outputBlobs)
  const { wrapper, button, select } = setup(testCannyRegistry(canny, invoke))
  expect(wrapper.get('.algo-summary').text()).toBe(canny.description)
  expect(wrapper.findAll('.io-pill--in').map(item => item.text())).toContain('输入原图')
  expect(wrapper.findAll('.io-pill--out').map(item => item.text())).toContain('输出边缘图')
  expect(wrapper.get('.work-inspector').text()).not.toContain('执行环境')
  expect(wrapper.get('.work-inspector').text()).not.toContain(canny.description)
  expect(wrapper.get('.work-toolbar').text()).toContain('浏览器 CPU')

  await select()
  await button('运行全部').trigger('click')
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('button[aria-label="梯度幅值与方向"]').exists()).toBe(true))
  await button('梯度幅值与方向').trigger('click')
  expect(wrapper.get('.step-detail').text()).toContain('输入 · gradient-x')
  expect(wrapper.get('.step-detail').text()).toContain('输出 · angle')
  expect(wrapper.get('.step-detail').text()).toContain('单位 °')
  expect(wrapper.find('.step-detail [aria-label="步骤讲解"] .katex').exists()).toBe(true)
  expect(wrapper.find('.step-detail pre.hljs-code code.hljs').exists()).toBe(true)
  expect(wrapper.find('.work-inspector .katex').exists()).toBe(false)
  expect(wrapper.find('.work-inspector pre').exists()).toBe(false)
  expect(wrapper.find('button[aria-label="加入对比"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('节点对比')
  expect(wrapper.text()).not.toContain('运行历史')
  expect(wrapper.find('.comparison').exists()).toBe(false)
  expect(wrapper.get('.pipeline [data-node="original"] img').attributes('alt')).toBe('原图')
  expect(wrapper.get('.pipeline [data-node="edges"] img').attributes('alt')).toBe('边缘图')
  const graph = wrapper.get('.pipeline').element
  const detail = wrapper.get('.step-detail').element
  expect(graph.compareDocumentPosition(detail) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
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
  expect(wrapper.get('.status-line').text()).toContain('处理完成')
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  await select('另一张图')
  expect(wrapper.get('.status-line').text()).toContain('待运行')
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
    categories: [...(pipelineRegistrations.categories ?? []), defineCategory({
      id: 'filter', name: '滤波', sampleContract: canny.sampleContract, semanticTags: [],
      groups: [{ id: 'custom', name: '滤波', algorithmIds: [twoBlurs.id] }],
    })],
    executors: [...testCannyRegistry(canny, invoke).executors.values()],
  }
  const { wrapper, button, select } = setup(createPipelineRegistry(config), 'canny', 'filter')
  const algorithm = wrapper.findAll('[role="treeitem"]').find(item => item.text() === '两次平滑')!
  await algorithm.get('.p-tree-node-content').trigger('click')
  expect(wrapper.get('h1').text()).toBe('两次平滑')
  await select()
  await vi.waitFor(() => expect(wrapper.find('button[aria-label="后一次"]').exists()).toBe(true))
  await button('后一次').trigger('click')
  expect(invoke).not.toHaveBeenCalled()
  const firstGroup = wrapper.get('.global-controls .parameter-group[aria-label="前一次"]')
  const lastGroup = wrapper.get('.global-controls .parameter-group[aria-label="后一次"]')
  const firstKernel = firstGroup.getComponent(SelectButton)
  const lastKernel = lastGroup.getComponent(SelectButton)
  expect(firstKernel.props('options')).toEqual([3, 5, 7].map(value => ({ value, label: String(value) })))
  expect(firstKernel.props('modelValue')).toBe(3)
  expect(lastKernel.props('modelValue')).toBe(7)
  const lastColor = (lastGroup.get('.inspector-fields').element as HTMLElement).style.getPropertyValue('--operation-color')
  expect(lastColor).toBe((wrapper.get('.pipeline [data-operation="last"]').element as HTMLElement).style.getPropertyValue('--node-color'))
  await button('单步运行').trigger('click')
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('前一次')
  expect(invoke).not.toHaveBeenCalled()

  await button('灰度化').trigger('click')
  await button('单步运行').trigger('click')
  await flushPromises()
  expect(invoke).toHaveBeenCalledTimes(1)
  await button('前一次').trigger('click')
  expect((firstGroup.get('.inspector-fields').element as HTMLElement).style.getPropertyValue('--operation-color')).not.toBe(lastColor)
  firstKernel.vm.$emit('update:modelValue', 5)
  await wrapper.vm.$nextTick()
  expect(firstKernel.props('modelValue')).toBe(5)
  expect(lastKernel.props('modelValue')).toBe(7)
  await button('后一次').trigger('click')
  expect(firstKernel.props('modelValue')).toBe(5)
  expect(lastKernel.props('modelValue')).toBe(7)
  await button('运行全部').trigger('click')
  await flushPromises()
  expect(wrapper.find('.comparison').exists()).toBe(false)
  expect(wrapper.get('.pipeline [data-node="source"] img').attributes('alt')).toBe('输入')
  expect(wrapper.get('.pipeline [data-node="second-image"] img').attributes('alt')).toBe('第二次产物')
  expect(invoke.mock.calls.flat().filter(call => 'kernel' in call.parameters).map(call => call.parameters.kernel)).toEqual([5, 7])
  wrapper.unmount()
})

test('桌面左右栏独立图标折叠与无障碍状态，窄屏抽屉呈现同一套全局控件', async () => {
  const { wrapper, button } = setup()
  const libToggle = button('收起算法栏')
  expect(libToggle.find('[data-sidebar-icon="left"]').exists()).toBe(true)
  expect(libToggle.attributes('aria-expanded')).toBe('true')
  expect(wrapper.find('.sidebar-rail--left .sidebar-toggle').exists()).toBe(true)

  const inspToggle = button('收起全局控件')
  expect(inspToggle.find('[data-sidebar-icon="right"]').exists()).toBe(true)
  expect(inspToggle.attributes('aria-expanded')).toBe('true')
  expect(wrapper.find('.sidebar-rail--right .sidebar-toggle').exists()).toBe(true)

  await libToggle.trigger('click')
  expect(wrapper.find('.library-collapsed').exists()).toBe(true)
  expect(wrapper.find('.inspector-collapsed').exists()).toBe(false)
  expect(button('展开算法栏').find('[data-sidebar-icon="left"]').exists()).toBe(true)

  await inspToggle.trigger('click')
  expect(wrapper.find('.inspector-collapsed').exists()).toBe(true)
  expect(button('展开全局控件').find('[data-sidebar-icon="right"]').exists()).toBe(true)
  wrapper.unmount()
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const narrow = setup()
  await narrow.wrapper.vm.$nextTick()
  expect(narrow.wrapper.find('.work-inspector').exists()).toBe(false)
  await narrow.button('算法').trigger('click')
  expect(narrow.wrapper.find('.algorithm-tree .tree-node-row').exists()).toBe(true)
  expect(narrow.wrapper.find('.algorithm-tree [data-tree-chevron]').exists()).toBe(true)
  await narrow.button('全局控件').trigger('click')
  expect(narrow.wrapper.findComponent(Slider).exists()).toBe(true)
  expect(narrow.wrapper.get('.global-controls').findAllComponents(InputNumber).map((control: { props(key: string): unknown }) => control.props('modelValue'))).toEqual([50, 150])
  expect(narrow.wrapper.find('.global-controls .katex').exists()).toBe(false)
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
  expect(wrapper.get('.status-line .status-tag').text()).toBe('处理完成')
  expect(wrapper.get('.status-line').text()).not.toContain('低阈值')
  expect((wrapper.findAllComponents(InputNumber)[0].props('modelValue'))).toBe(70)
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

test('左栏按当前 sidebar 展示二级小类并默认展开', () => {
  const { wrapper } = setup(createPipelineRegistry(pipelineRegistrations))
  const tree = wrapper.getComponent(Tree)
  type Node = { key: string; label?: string; selectable?: boolean; children?: Node[] }
  const nodes = tree.props('value') as Node[]
  expect(nodes.map(node => [node.key, node.label, node.selectable])).toEqual([
    ['basic-image-processing:representation-normalization', '表示与归一化', false],
    ['basic-image-processing:smoothing-enhancement', '平滑与增强', false],
    ['basic-image-processing:filtering-edges', '滤波与边缘', false],
    ['basic-image-processing:scale-statistics', '尺度与统计', false],
  ])
  expect(nodes[2].children?.map(node => node.label)).toContain('Canny 边缘检测')
  expect(tree.props('expandedKeys')).toMatchObject({ 'basic-image-processing:filtering-edges': true })
  wrapper.unmount()
})

test('未传 sidebar 时按分类、小类、算法三层展示', () => {
  const wrapper = mount(PipelineWorkspace, {
    props: { registry: testCannyRegistry(), algorithmId: 'canny', executorId: OPENCV_ENVIRONMENT.id },
    attachTo: document.body, global: { plugins: [PrimeVue], stubs: { teleport: true } },
  })
  const tree = wrapper.getComponent(Tree)
  type Node = { key: string; label?: string }
  const nodes = tree.props('value') as Node[]
  expect(nodes.map(node => [node.key, node.label])).toEqual([
    ['basic-image-processing', '基础图像处理'],
    ['feature-extraction', '特征提取与匹配'],
    ['image-classification', '图像分类'],
    ['object-detection', '目标检测'],
    ['image-segmentation', '图像分割'],
  ])
  expect(tree.props('expandedKeys')).toMatchObject({
    'basic-image-processing': true, 'basic-image-processing:representation-normalization': true,
    'feature-extraction': true, 'feature-extraction:corners-local': true,
  })
  wrapper.unmount()
})

test('基础页面显示四个小类和全部实验', () => {
  const { wrapper } = setup(createPipelineRegistry(pipelineRegistrations), 'color-space', 'basic-image-processing')
  const tree = wrapper.getComponent(Tree)
  type Node = { key: string; label?: string; children?: Node[] }
  const nodes = tree.props('value') as Node[]
  expect(nodes.map(node => node.label)).toEqual(['表示与归一化', '平滑与增强', '滤波与边缘', '尺度与统计'])
  expect(nodes[0].children?.map(node => node.label)).toEqual(['颜色空间转换', '灰度归一化', '几何归一化'])
  expect(nodes[1].children?.map(node => node.label)).toEqual(['高斯平滑', '中值滤波', '对比度调整', '直方图均衡化', 'Gabor 增强'])
  expect(nodes[2].children?.map(node => node.label)).toEqual(['预设核卷积', '边缘与导数响应', 'Canny 边缘检测'])
  expect(nodes[3].children?.map(node => node.label)).toEqual(['LoG 与 DoG', '积分图', '连通域分析'])
  expect(tree.props('expandedKeys')).toMatchObject(Object.fromEntries(nodes.map(node => [node.key, true])))
  wrapper.unmount()
})

test('特征页面显示三个小类和全部实验', () => {
  const { wrapper } = setup(createPipelineRegistry(pipelineRegistrations), 'harris', 'feature-extraction')
  const tree = wrapper.getComponent(Tree)
  type Node = { key: string; label?: string; children?: Node[] }
  const nodes = tree.props('value') as Node[]
  expect(nodes.map(node => node.label)).toEqual(['角点与局部特征', '纹理与梯度', '汇聚与聚类', '特征匹配与拼接'])
  expect(nodes[0].children?.map(node => node.label)).toEqual(['Harris 角点检测', 'FAST 角点检测', 'SIFT 特征', 'ORB 特征'])
  expect(nodes[1].children?.map(node => node.label)).toEqual(['Gabor 滤波器组'])
  expect(nodes[2].children?.map(node => node.label)).toEqual(['视觉词袋', 'K-Means 聚类', '特征融合'])
  expect(tree.props('expandedKeys')).toMatchObject(Object.fromEntries(nodes.map(node => [node.key, true])))
  wrapper.unmount()
})

test('选择素材弹窗保留当前输入，明确取帧才替换并返回工具条焦点', async () => {
  const { wrapper, button, select } = setup()
  await select('保留图像')
  await button('选择素材').trigger('click')
  const media = wrapper.getComponent(MediaInput)
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, blob: async () => new Blob(['video'], { type: 'video/mp4' }),
  })))
  await media.get('button[aria-label="实景行人短片"]').trigger('click')
  await flushPromises()
  expect(media.find('video').exists()).toBe(true)
  expect(wrapper.get('.status-line').text()).toContain('保留图像')
  expect(wrapper.get('.work-toolbar').text()).not.toContain('保留图像')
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
  expect(wrapper.get('.status-line').text()).toContain('实景行人短片')
  expect(wrapper.get('.work-toolbar').text()).not.toContain('实景行人短片')
  const mediaDialog = wrapper.findAllComponents({ name: 'Dialog' }).find(dialog => dialog.props('header') === '选择素材')!
  expect(mediaDialog.props('dismissableMask')).toBe(true)
  mediaDialog.vm.$emit('update:visible', false)
  await flushPromises()
  mediaDialog.vm.$emit('after-hide')
  expect(wrapper.get('.status-line').text()).toContain('实景行人短片')
  expect(document.activeElement).toBe(button('选择素材').element)
  wrapper.unmount()
})

test('after-workspace 插槽放入中间区域并与 output 同列对齐', () => {
  const registry = testCannyRegistry()
  const withoutSlot = mount(PipelineWorkspace, {
    props: { registry, algorithmId: 'canny', executorId: OPENCV_ENVIRONMENT.id },
    attachTo: document.body,
    global: { plugins: [PrimeVue], stubs: { teleport: true } },
  })
  expect(withoutSlot.get('.workspace-layout').classes()).not.toContain('has-after')
  expect(withoutSlot.find('.workspace-after').exists()).toBe(false)
  withoutSlot.unmount()

  const withSlot = mount(PipelineWorkspace, {
    props: { registry, algorithmId: 'canny', executorId: OPENCV_ENVIRONMENT.id },
    slots: { 'after-workspace': '<div class="compare-probe">对照区</div>' },
    attachTo: document.body,
    global: { plugins: [PrimeVue], stubs: { teleport: true } },
  })
  const layout = withSlot.get('.workspace-layout')
  expect(layout.classes()).toContain('has-after')
  const after = layout.get('.workspace-after')
  expect(after.find('.compare-probe').exists()).toBe(true)
  withSlot.unmount()
})
