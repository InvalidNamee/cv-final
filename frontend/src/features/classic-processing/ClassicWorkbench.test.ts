import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Select from 'primevue/select'
import Slider from 'primevue/slider'
import InputNumber from 'primevue/inputnumber'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from './ClassicWorkbench.vue'
import MediaInput from '../media-input/MediaInput.vue'
import { ALGORITHMS, type Algorithm } from './algorithms'

type ProcessHandler = (form: FormData) => Promise<Response>

const okResponse = (form: FormData, extra: Record<string, unknown> = {}) => {
  const params = JSON.parse(form.get('params') as string)
  return Response.json({ imageBase64: 'UE5H', algorithm: form.get('algorithm'), params: { ...params, ...extra }, backend: 'cpu' })
}

let processHandler: ProcessHandler

// jsdom 的 Blob 无法交给 Node 的 Response，样例请求直接返回 blob
function stubFetch(sample: Blob = new Blob(['sample'], { type: 'image/png' })) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) => url.startsWith('/samples/')
    ? Promise.resolve({ ok: true, blob: async () => sample })
    : processHandler(init!.body as FormData))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  let count = 0
  URL.createObjectURL = vi.fn(() => `blob:input-${++count}`)
  URL.revokeObjectURL = vi.fn()
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })))
  processHandler = async (form) => okResponse(form)
})

afterEach(() => vi.unstubAllGlobals())

async function mountWithInput(label = 'photo.png', blob = new Blob(['image'], { type: 'image/png' })) {
  const fetchMock = stubFetch()
  const wrapper = mount(App, { global: { plugins: [PrimeVue] } })
  await flushPromises()
  await selectInput(wrapper, label, blob)
  return { wrapper, fetchMock }
}

async function selectInput(wrapper: VueWrapper, label: string, blob = new Blob([label], { type: 'image/png' })) {
  wrapper.findComponent(MediaInput).vm.$emit('select', { blob, label })
  await flushPromises()
}

async function setSelect(wrapper: VueWrapper, id: string, value: string | number) {
  const control = wrapper.findAllComponents(Select).find(item => item.props('inputId') === id)!
  control.vm.$emit('update:modelValue', value)
  await flushPromises()
}

async function chooseMethod(wrapper: VueWrapper, algorithm: Algorithm) {
  const option = wrapper.findAll('[role="option"]').find(item => item.text().includes(ALGORITHMS[algorithm].name))!
  await option.trigger('click')
  await flushPromises()
}

async function setNumber(wrapper: VueWrapper, id: string, value: number) {
  const control = wrapper.findAllComponents(InputNumber).find(item => item.props('inputId') === id)!
  control.vm.$emit('update:modelValue', value)
  await flushPromises()
}

async function run(wrapper: VueWrapper) {
  await wrapper.get('button.run').trigger('click')
  await flushPromises()
}

function lastForm(fetchMock: ReturnType<typeof stubFetch>) {
  const call = fetchMock.mock.calls.filter(([url]) => url === '/api/process').at(-1)!
  return call[1]!.body as FormData
}

function deferred() {
  let resolve!: (response: Response) => void
  const promise = new Promise<Response>((done) => { resolve = done })
  return { promise, resolve }
}

test('展开和收起算法说明时仍可运行', async () => {
  const { wrapper } = await mountWithInput()
  const toggle = wrapper.get('button[aria-expanded]')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('true')
  expect(wrapper.get('.settings').text()).toContain('cv2.GaussianBlur')
  await run(wrapper)
  expect(wrapper.find('.result img').exists()).toBe(true)
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  wrapper.unmount()
})

test('未选择输入时不能运行，选择后展示原输入', async () => {
  stubFetch()
  const wrapper = mount(App, { global: { plugins: [PrimeVue] } })
  await flushPromises()
  expect(wrapper.get('button.run').attributes('disabled')).toBeDefined()

  await selectInput(wrapper, 'photo.png')
  expect(wrapper.get('button.run').attributes('disabled')).toBeUndefined()
  expect(wrapper.get('.original img').attributes('src')).toBe('blob:input-1')
  expect(wrapper.get('.original figcaption').text()).toContain('photo.png')
})

test.each([
  ['gaussian', 'kernelSize', '7', { kernelSize: 7 }, '核大小7 × 7'],
  ['contrast', 'gain', '2.5', { gain: 2.5 }, '增益2.5'],
  ['convolution', 'kernel', 'mean', { kernel: 'mean' }, '预设核均值'],
  ['harris', 'qualityLevel', '0.1', { qualityLevel: 0.1 }, '质量阈值0.1'],
  ['canny', 'high', '200', { low: 50, high: 200 }, '高阈值200'],
] as const)('%s 表单可调参运行', async (algorithm, field, value, expected, shown) => {
  const { wrapper, fetchMock } = await mountWithInput()
  await chooseMethod(wrapper, algorithm)
  if (field === 'kernel') await setSelect(wrapper, field, value)
  else if (field === 'kernelSize') await setSelect(wrapper, field, Number(value))
  else if (field === 'high') await setNumber(wrapper, field, Number(value))
  else {
    wrapper.getComponent(Slider).vm.$emit('update:modelValue', Number(value))
    await flushPromises()
  }
  await run(wrapper)

  const form = lastForm(fetchMock)
  expect(form.get('algorithm')).toBe(algorithm)
  expect(JSON.parse(form.get('params') as string)).toEqual(expected)
  expect(await (form.get('image') as Blob).text()).toBe('image')
  expect(wrapper.get('.result img').attributes('src')).toBe('data:image/png;base64,UE5H')
  expect(wrapper.get('.result figcaption').text()).toContain(ALGORITHMS[algorithm].name)
  expect(wrapper.get('.result figcaption').text()).toContain('后端 CPU')
  expect(wrapper.get('.result .params').text()).toContain(shown)
})

test('同一输入换算法重新运行，原输入保留', async () => {
  const { wrapper, fetchMock } = await mountWithInput()
  await run(wrapper)
  expect(wrapper.get('.result figcaption').text()).toContain('高斯平滑')

  await chooseMethod(wrapper, 'canny')
  expect(wrapper.find('.result img').exists()).toBe(false)
  await run(wrapper)

  expect(wrapper.get('.original img').attributes('src')).toBe('blob:input-1')
  expect(wrapper.get('.result figcaption').text()).toContain('Canny 边缘')
  expect(wrapper.get('.result .params').text()).toContain('低阈值50')
  expect(wrapper.get('.result .params').text()).toContain('高阈值150')
  expect(lastForm(fetchMock).get('algorithm')).toBe('canny')
})

test('视频静态帧走同一处理接口', async () => {
  const frame = new Blob(['frame'], { type: 'image/png' })
  const { wrapper, fetchMock } = await mountWithInput('clip.mp4 · 1.23 s', frame)
  await run(wrapper)

  expect(wrapper.get('.original figcaption').text()).toContain('clip.mp4 · 1.23 s')
  expect(await (lastForm(fetchMock).get('image') as Blob).text()).toBe('frame')
  expect(wrapper.find('.result img').exists()).toBe(true)
})

test('卷积结果展示响应中的矩阵，并与预设核一致', async () => {
  const backendMean = Array.from({ length: 3 }, () => Array(3).fill(0.1111111119389534))
  processHandler = async (form) => okResponse(form, { matrix: backendMean })
  const { wrapper } = await mountWithInput()
  await chooseMethod(wrapper, 'convolution')
  await setSelect(wrapper, 'kernel', 'mean')
  await run(wrapper)

  const preset = wrapper.get('.preset-matrix').findAll('td').map((cell) => cell.text())
  const actual = wrapper.get('.result-matrix').findAll('td').map((cell) => cell.text())
  expect(actual).toEqual(Array(9).fill('0.111'))
  expect(actual).toEqual(preset)
})

test('阈值不合法时提示原因，修正后可重新运行', async () => {
  processHandler = async (form) => {
    const { low, high } = JSON.parse(form.get('params') as string)
    return low < high ? okResponse(form) : Response.json({ detail: 'Canny 阈值须为整数，且 0 ≤ low < high ≤ 255' }, { status: 400 })
  }
  const { wrapper } = await mountWithInput()
  await chooseMethod(wrapper, 'canny')
  await setNumber(wrapper, 'low', 180)
  await run(wrapper)

  expect(wrapper.get('[role="alert"]').text()).toContain('low < high')
  expect(wrapper.find('.result img').exists()).toBe(false)

  await setNumber(wrapper, 'low', 60)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  await run(wrapper)
  expect(wrapper.find('.result img').exists()).toBe(true)
})

test('服务失败时提示且不保留旧结果，恢复后可重试', async () => {
  const { wrapper } = await mountWithInput()
  await run(wrapper)
  expect(wrapper.find('.result img').exists()).toBe(true)

  processHandler = () => Promise.reject(new TypeError('Failed to fetch'))
  await run(wrapper)
  expect(wrapper.get('[role="alert"]').text()).toContain('处理失败')
  expect(wrapper.find('.result img').exists()).toBe(false)
  expect(wrapper.get('button.run').attributes('disabled')).toBeUndefined()

  processHandler = async () => new Response('Internal Server Error', { status: 500 })
  await run(wrapper)
  expect(wrapper.get('[role="alert"]').text()).toContain('处理失败')

  processHandler = async (form) => okResponse(form)
  await run(wrapper)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(wrapper.find('.result img').exists()).toBe(true)
})

test('运行中显示处理状态并禁止重复提交', async () => {
  const pending = deferred()
  processHandler = () => pending.promise
  const { wrapper } = await mountWithInput()
  await run(wrapper)

  expect(wrapper.get('button.run').text()).toBe('处理中…')
  expect(wrapper.get('button.run').attributes('disabled')).toBeDefined()
  pending.resolve(Response.json({ imageBase64: 'UE5H', algorithm: 'gaussian', params: { kernelSize: 5 }, backend: 'cpu' }))
  await flushPromises()
  expect(wrapper.get('button.run').text()).toBe('运行')
})

test.each([
  ['更换输入', (wrapper: VueWrapper) => selectInput(wrapper, 'clip.mp4 · 4.50 s')],
  ['更换算法', (wrapper: VueWrapper) => chooseMethod(wrapper, 'contrast')],
  ['调整参数', (wrapper: VueWrapper) => setSelect(wrapper, 'kernelSize', 9)],
])('%s后丢弃迟到的旧响应', async (_scenario, change) => {
  const pending = deferred()
  processHandler = () => pending.promise
  const { wrapper } = await mountWithInput()
  await run(wrapper)

  await change(wrapper)
  pending.resolve(Response.json({ imageBase64: 'T0xE', algorithm: 'gaussian', params: { kernelSize: 5 }, backend: 'cpu' }))
  await flushPromises()

  expect(wrapper.find('.result img').exists()).toBe(false)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(wrapper.get('button.run').attributes('disabled')).toBeUndefined()
})

test('五种方法直接可见，点击切换，再次点击已选项不会取消', async () => {
  const { wrapper } = await mountWithInput()
  const options = wrapper.findAll('[role="option"]')
  expect(options.map(item => item.text())).toEqual(
    Object.values(ALGORITHMS).map(({ name, call }) => `${name}${call}`),
  )
  await chooseMethod(wrapper, 'harris')
  expect(wrapper.get('.settings').text()).toContain('质量阈值')
  await chooseMethod(wrapper, 'harris')
  expect(wrapper.get('[role="option"][aria-selected="true"]').text()).toContain('Harris 角点')
  await wrapper.get('[role="option"][aria-selected="true"]').trigger('click', { metaKey: true })
  await flushPromises()
  expect(wrapper.get('[role="option"][aria-selected="true"]').text()).toContain('Harris 角点')
  expect(wrapper.get('.settings').text()).toContain('质量阈值')
  await chooseMethod(wrapper, 'canny')
  expect(wrapper.find('#low').exists()).toBe(true)
})

test('卷积结果以中文名称展示预设核', async () => {
  const { wrapper } = await mountWithInput()
  await chooseMethod(wrapper, 'convolution')
  await run(wrapper)
  expect(wrapper.get('.result .params').text()).toContain('预设核锐化')
  expect(wrapper.get('.result .params').text()).not.toContain('sharpen')
})

test('未选择素材时显示空状态，可直接打开内置样例', async () => {
  const fetchMock = stubFetch()
  const wrapper = mount(App, { global: { plugins: [PrimeVue] } })
  await flushPromises()
  expect(wrapper.get('.empty').text()).toContain('选择素材')
  expect(wrapper.find('.compare').exists()).toBe(false)
  expect(wrapper.get('button.run').attributes('disabled')).toBeDefined()
  expect(wrapper.get('.file-state').text()).toBe('未选择文件')

  await wrapper.get('.empty button').trigger('click')
  await flushPromises()
  expect(fetchMock).toHaveBeenCalledWith('/samples/shapes-low-contrast.png')
  expect(wrapper.find('.empty').exists()).toBe(false)
  expect(wrapper.get('.original figcaption').text()).toContain('示例图像')
  expect(wrapper.get('.file-state').text()).toBe('示例图像')
  expect(wrapper.get('button.run').attributes('disabled')).toBeUndefined()
})

test('打开视频但尚未取帧时，原输入区提示取帧', async () => {
  stubFetch(new Blob(['mp4'], { type: 'video/mp4' }))
  const wrapper = mount(App, { global: { plugins: [PrimeVue] }, attachTo: document.body })
  await flushPromises()
  await wrapper.findAll('.empty button')[1].trigger('click')
  await flushPromises()

  expect(document.querySelector('#classic-player video')).not.toBeNull()
  expect(wrapper.get('.original .frame').text()).toContain('选取当前画面')
  expect(wrapper.get('button.run').attributes('disabled')).toBeDefined()
  wrapper.unmount()
})
