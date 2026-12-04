import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import MediaInput, { type MediaSelection } from '../../../src/features/media-input/MediaInput.vue'

const png = (text = 'png') => new File([text], 'photo.png', { type: 'image/png' })
const mp4 = () => new File(['mp4'], 'clip.mp4', { type: 'video/mp4' })
// jsdom 的 Blob 无法交给 Node 的 Response，直接模拟 fetch 结果
const fetched = (blob: Blob) => vi.fn(async () => ({ ok: true, blob: async () => blob }))
const mountMedia = () => mount(MediaInput, { global: { plugins: [PrimeVue] } })

function deferred<Value>() {
  let resolve!: (value: Value) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<Value>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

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
  const wrapper = mountMedia()
  const file = png()
  await choose(wrapper, file)

  expect(selections(wrapper).at(-1)).toMatchObject({ blob: file, label: 'photo.png', metadata: { source: 'local-file' } })
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
})

test('打开内置图像样例', async () => {
  const blob = new Blob(['sample'], { type: 'image/png' })
  const fetchMock = fetched(blob)
  vi.stubGlobal('fetch', fetchMock)
  const wrapper = mountMedia()
  await wrapper.get('.samples button:first-child').trigger('click')
  await flushPromises()

  expect(fetchMock).toHaveBeenCalledWith('/samples/canny-shapes.png')
  const selection = selections(wrapper).at(-1)
  expect(selection?.label).toContain('示例图像')
  expect(selection?.metadata).toMatchObject({ source: 'asset', asset: 'canny-shapes' })
  expect(await selection?.blob.text()).toBe('sample')
})

test('损坏图像不作为输入，可以重新选择有效图像', async () => {
  const wrapper = mountMedia()
  await choose(wrapper, png('broken'))

  expect(wrapper.get('[role="alert"]').text()).toContain('无法读取图像')
  expect(selections(wrapper)).toEqual([null])

  const valid = png()
  await choose(wrapper, valid)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  expect(selections(wrapper).at(-1)).toMatchObject({ blob: valid, label: 'photo.png', metadata: { source: 'local-file' } })
})

test('不支持的文件给出提示', async () => {
  const wrapper = mountMedia()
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
  const wrapper = mountMedia()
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
  const wrapper = mountMedia()
  await wrapper.get('.samples button:last-child').trigger('click')
  await flushPromises()

  expect(wrapper.find('video').exists()).toBe(true)
  expect(selections(wrapper)).toEqual([null])
})

test('浏览器无法播放视频时提示并允许重新选择', async () => {
  const wrapper = mountMedia()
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

test('离开媒体模块释放视频地址，选择图片不会自动请求处理', async () => {
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const wrapper = mountMedia()
  await choose(wrapper, png())
  await choose(wrapper, mp4())
  wrapper.unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3)
  expect(fetchMock).not.toHaveBeenCalled()
})

test.each([false, true])('样例请求过期：失败=%s', async (fails) => {
  const pending = deferred<{ ok: boolean; blob: () => Promise<Blob> }>()
  vi.stubGlobal('fetch', () => pending.promise)
  const wrapper = mountMedia()
  await wrapper.get('.samples button:first-child').trigger('click')
  const latest = png()
  await choose(wrapper, latest)
  if (fails) pending.reject(new Error('old request'))
  else pending.resolve({ ok: true, blob: async () => png('old') })
  await flushPromises()
  expect(selections(wrapper).at(-1)?.blob).toBe(latest)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  wrapper.unmount()
})

test.each([false, true])('图像解码过期：失败=%s', async (fails) => {
  const pending = deferred<{ close: () => void }>()
  const close = vi.fn()
  vi.mocked(createImageBitmap).mockImplementationOnce(() => pending.promise as Promise<ImageBitmap>)
  const wrapper = mountMedia()
  await choose(wrapper, png())
  await choose(wrapper, mp4())
  if (fails) pending.reject(new Error('old decode'))
  else pending.resolve({ close })
  await flushPromises()
  expect(wrapper.find('video').exists()).toBe(true)
  expect(selections(wrapper).at(-1)).toBeNull()
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  if (!fails) expect(close).toHaveBeenCalled()
  wrapper.unmount()
})

test.each([false, true])('视频截图过期：失败=%s', async (fails) => {
  let complete!: BlobCallback
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => { complete = callback })
  const wrapper = mountMedia()
  await choose(wrapper, mp4())
  await setVideoState(wrapper, { readyState: 4, paused: true, videoWidth: 640, videoHeight: 360 }, 'seeked')
  await wrapper.get('.video button').trigger('click')
  const latest = png()
  await choose(wrapper, latest)
  complete(fails ? null : png('old'))
  await flushPromises()
  expect(selections(wrapper).at(-1)?.blob).toBe(latest)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  wrapper.unmount()
})

test('文件控件以中文显示未选择状态和当前素材', async () => {
  const wrapper = mountMedia()
  expect(wrapper.get('.file-state').text()).toBe('未选择文件')
  await choose(wrapper, png())
  expect(wrapper.get('.file-state').text()).toBe('photo.png')
  await choose(wrapper, png('broken'))
  expect(wrapper.get('.file-state').text()).toBe('未选择文件')
})

test('视频工具条显示播放时间和取帧条件', async () => {
  const wrapper = mountMedia()
  await choose(wrapper, mp4())
  const hint = () => wrapper.get('.frame-tools .hint').text()
  expect(hint()).toBe('视频加载中')

  await setVideoState(wrapper, { readyState: 4, paused: false, currentTime: 2.5 }, 'timeupdate')
  expect(hint()).toBe('暂停后可选取画面')
  expect(wrapper.get('.frame-tools .time').text()).toBe('2.50 s')

  await setVideoState(wrapper, { paused: true, seeking: true }, 'seeking')
  expect(hint()).toBe('画面加载中')

  await setVideoState(wrapper, { seeking: false, currentTime: 3 }, 'seeked')
  expect(hint()).toBe('可选取当前画面')
  expect(wrapper.get('.frame-tools .time').text()).toBe('3.00 s')
  expect(wrapper.get('.video button').attributes('disabled')).toBeUndefined()
})
