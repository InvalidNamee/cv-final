import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import App from './App.vue'
import MediaInput from './MediaInput.vue'

type ProcessHandler = (form: FormData) => Promise<Response>

const okResponse = (form: FormData, extra: Record<string, unknown> = {}) => {
  const params = JSON.parse(form.get('params') as string)
  return Response.json({ imageBase64: 'UE5H', algorithm: form.get('algorithm'), params: { ...params, ...extra }, backend: 'cpu' })
}

let processHandler: ProcessHandler

function stubFetch(health: () => Promise<Response> = () => Promise.resolve(Response.json({ status: 'ok' }))) {
  const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    url === '/api/process' ? processHandler(init!.body as FormData) : health(),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  let count = 0
  URL.createObjectURL = vi.fn(() => `blob:input-${++count}`)
  URL.revokeObjectURL = vi.fn()
  processHandler = async (form) => okResponse(form)
})

afterEach(() => vi.unstubAllGlobals())

async function mountWithInput(label = 'photo.png', blob = new Blob(['image'], { type: 'image/png' })) {
  const fetchMock = stubFetch()
  const wrapper = mount(App)
  await flushPromises()
  await selectInput(wrapper, label, blob)
  return { wrapper, fetchMock }
}

async function selectInput(wrapper: VueWrapper, label: string, blob = new Blob([label], { type: 'image/png' })) {
  wrapper.findComponent(MediaInput).vm.$emit('select', { blob, label })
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

test.each([
  ['健康检查成功', () => Promise.resolve(Response.json({ status: 'ok' })), '后端已连接'],
  ['请求失败', () => Promise.reject(new Error('网络错误')), '无法连接后端'],
  ['HTTP 错误', () => Promise.resolve(new Response(null, { status: 503 })), '无法连接后端'],
  ['响应不符合契约', () => Promise.resolve(Response.json({ status: 'unknown' })), '无法连接后端'],
] as const)('%s', async (_scenario, request, expected) => {
  const fetchMock = stubFetch(request)
  const wrapper = mount(App)
  await flushPromises()

  expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.any(Object))
  expect(wrapper.get('[role="status"]').text()).toBe(expected)
  wrapper.unmount()
})

test('未选择输入时不能运行，选择后展示原输入', async () => {
  stubFetch()
  const wrapper = mount(App)
  await flushPromises()
  expect(wrapper.get('button.run').attributes('disabled')).toBeDefined()

  await selectInput(wrapper, 'photo.png')
  expect(wrapper.get('button.run').attributes('disabled')).toBeUndefined()
  expect(wrapper.get('.original img').attributes('src')).toBe('blob:input-1')
  expect(wrapper.get('.original figcaption').text()).toContain('photo.png')
})

test.each([
  ['gaussian', 'kernelSize', '7', { kernelSize: 7 }],
  ['contrast', 'gain', '2.5', { gain: 2.5 }],
  ['convolution', 'kernel', 'mean', { kernel: 'mean' }],
  ['harris', 'qualityLevel', '0.1', { qualityLevel: 0.1 }],
  ['canny', 'high', '200', { low: 50, high: 200 }],
] as const)('%s 表单可调参运行', async (algorithm, field, value, expected) => {
  const { wrapper, fetchMock } = await mountWithInput()
  await wrapper.get('select[name="algorithm"]').setValue(algorithm)
  await wrapper.get(`[name="${field}"]`).setValue(value)
  await run(wrapper)

  const form = lastForm(fetchMock)
  expect(form.get('algorithm')).toBe(algorithm)
  expect(JSON.parse(form.get('params') as string)).toEqual(expected)
  expect(await (form.get('image') as Blob).text()).toBe('image')
  expect(wrapper.get('.result img').attributes('src')).toBe('data:image/png;base64,UE5H')
  expect(wrapper.get('.result .meta').text()).toContain('后端 CPU')
  expect(wrapper.get('.result .meta').text()).toContain(String(Object.values(expected).at(-1)))
})

test('同一输入换算法重新运行，原输入保留', async () => {
  const { wrapper, fetchMock } = await mountWithInput()
  await run(wrapper)
  expect(wrapper.get('.result .meta').text()).toContain('高斯平滑')

  await wrapper.get('select[name="algorithm"]').setValue('canny')
  expect(wrapper.find('.result img').exists()).toBe(false)
  await run(wrapper)

  expect(wrapper.get('.original img').attributes('src')).toBe('blob:input-1')
  expect(wrapper.get('.result .meta').text()).toContain('Canny 边缘')
  expect(wrapper.get('.result .meta').text()).toContain('低阈值 50 · 高阈值 150')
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
  await wrapper.get('select[name="algorithm"]').setValue('convolution')
  await wrapper.get('select[name="kernel"]').setValue('mean')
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
  await wrapper.get('select[name="algorithm"]').setValue('canny')
  await wrapper.get('[name="low"]').setValue('180')
  await run(wrapper)

  expect(wrapper.get('[role="alert"]').text()).toContain('low < high')
  expect(wrapper.find('.result img').exists()).toBe(false)

  await wrapper.get('[name="low"]').setValue('60')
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
  ['更换算法', (wrapper: VueWrapper) => wrapper.get('select[name="algorithm"]').setValue('contrast')],
  ['调整参数', (wrapper: VueWrapper) => wrapper.get('select[name="kernelSize"]').setValue('9')],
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
