import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import MediaInput, { type MediaSelection } from './MediaInput.vue'

const png = (text = 'png') => new File([text], 'photo.png', { type: 'image/png' })
const mp4 = () => new File(['mp4'], 'clip.mp4', { type: 'video/mp4' })
// jsdom 的 Blob 无法交给 Node 的 Response，直接模拟 fetch 结果
const fetched = (blob: Blob) => vi.fn(async () => ({ ok: true, blob: async () => blob }))

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:video')
  URL.revokeObjectURL = vi.fn()
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    if ((await blob.text()) === 'broken') throw new Error('decode failed')
    return { close: vi.fn() }
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function choose(wrapper: VueWrapper, file: File) {
  const input = wrapper.get('input[type="file"]')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
  await flushPromises()
}

function selections(wrapper: VueWrapper) {
  return (wrapper.emitted<[MediaSelection | null]>('select') ?? []).map(([selection]) => selection)
}

function setVideoState(wrapper: VueWrapper, state: Record<string, unknown>, event: string) {
  const video = wrapper.get('video')
  for (const [key, value] of Object.entries(state)) {
    Object.defineProperty(video.element, key, { value, configurable: true, writable: true })
  }
  return video.trigger(event)
}

test('选择本地图像后作为处理输入', async () => {
  const wrapper = mount(MediaInput)
  const file = png()
  await choose(wrapper, file)

  expect(selections(wrapper).at(-1)).toEqual({ blob: file, label: 'photo.png' })
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
})

test('打开内置图像样例', async () => {
  const blob = new Blob(['sample'], { type: 'image/png' })
  const fetchMock = fetched(blob)
  vi.stubGlobal('fetch', fetchMock)
  const wrapper = mount(MediaInput)
  await wrapper.get('button').trigger('click')
  await flushPromises()

  expect(fetchMock).toHaveBeenCalledWith('/samples/shapes-low-contrast.png')
  const selection = selections(wrapper).at(-1)
  expect(selection?.label).toContain('示例图像')
  expect(await selection?.blob.text()).toBe('sample')
})

test('损坏图像不作为输入，可以重新选择有效图像', async () => {
  const wrapper = mount(MediaInput)
  await choose(wrapper, png('broken'))

  expect(wrapper.get('[role="alert"]').text()).toContain('无法读取图像')
  expect(selections(wrapper)).toEqual([null])

  const valid = png()
  await choose(wrapper, valid)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(selections(wrapper).at(-1)).toEqual({ blob: valid, label: 'photo.png' })
})

test('不支持的文件给出提示', async () => {
  const wrapper = mount(MediaInput)
  await choose(wrapper, new File(['x'], 'notes.txt', { type: 'text/plain' }))

  expect(wrapper.get('[role="alert"]').text()).toContain('不支持')
  expect(selections(wrapper)).toEqual([null])
})

test('视频画面就绪且暂停后才能取帧，重新取帧替换前一帧', async () => {
  const drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
    callback(new Blob([`frame ${this.width}x${this.height}`], { type: 'image/png' }))
  })
  const wrapper = mount(MediaInput)
  await choose(wrapper, mp4())
  const capture = wrapper.get('.video button')

  expect(wrapper.get('video').attributes('src')).toBe('blob:video')
  expect(capture.attributes('disabled')).toBeDefined()

  await setVideoState(wrapper, { readyState: 4, paused: false, videoWidth: 640, videoHeight: 360 }, 'play')
  expect(capture.attributes('disabled')).toBeDefined()

  await setVideoState(wrapper, { paused: true, seeking: true }, 'seeking')
  expect(capture.attributes('disabled')).toBeDefined()

  await setVideoState(wrapper, { seeking: false, currentTime: 1.234 }, 'seeked')
  expect(capture.attributes('disabled')).toBeUndefined()
  await capture.trigger('click')
  await flushPromises()

  const first = selections(wrapper).at(-1)
  expect(first?.label).toBe('clip.mp4 · 1.23 s')
  expect(await first?.blob.text()).toBe('frame 640x360')
  expect(drawImage).toHaveBeenCalledWith(wrapper.get('video').element, 0, 0)

  await setVideoState(wrapper, { currentTime: 4.5 }, 'seeked')
  await capture.trigger('click')
  await flushPromises()
  expect(selections(wrapper).at(-1)?.label).toBe('clip.mp4 · 4.50 s')
})

test('打开内置视频样例', async () => {
  vi.stubGlobal('fetch', fetched(new Blob(['mp4'], { type: 'video/mp4' })))
  const wrapper = mount(MediaInput)
  await wrapper.findAll('button')[1].trigger('click')
  await flushPromises()

  expect(wrapper.find('video').exists()).toBe(true)
  expect(selections(wrapper)).toEqual([null])
})

test('浏览器无法播放视频时提示并允许重新选择', async () => {
  const wrapper = mount(MediaInput)
  await choose(wrapper, mp4())
  await wrapper.get('video').trigger('error')

  expect(wrapper.get('[role="alert"]').text()).toContain('无法播放')
  expect(wrapper.find('video').exists()).toBe(false)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video')
  expect(selections(wrapper)).toEqual([null])

  await choose(wrapper, png())
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(selections(wrapper).at(-1)?.label).toBe('photo.png')
})
