import { afterEach, expect, test, vi } from 'vitest'
import { classificationModels, classifyImage } from '../../src/api/classification'

afterEach(() => vi.unstubAllGlobals())

test('分类请求携带取消信号、实际图片和目标类别', async () => {
  const fetchMock = vi.fn(async () => Response.json({ predictions: [] }))
  vi.stubGlobal('fetch', fetchMock)
  const signal = new AbortController().signal
  await classifyImage('resnet18', new Blob(['source'], { type: 'image/png' }), {
    topK: 3, includeFeatureMaps: false, includeGradCam: true, targetClassIndex: 217,
  }, signal)
  const [url, options] = fetchMock.mock.calls[0] as unknown as [string, { body: FormData; signal: AbortSignal }]
  expect(url).toBe('/api/classify')
  expect(options.signal).toBe(signal)
  expect(options.body.get('algorithm')).toBe('resnet18')
  expect(options.body.get('image')).toBeInstanceOf(Blob)
  expect(JSON.parse(String(options.body.get('params')))).toEqual({
    topK: 3, includeFeatureMaps: false, includeGradCam: true, targetClassIndex: 217,
  })
})

test('把 503 准备说明与离线错误交给调用方，并保留取消错误', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ detail: '本地权重缺失，请准备权重' }, { status: 503 })))
  await expect(classificationModels()).rejects.toThrow('本地权重缺失')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('connection failed') }))
  await expect(classificationModels()).rejects.toThrow('无法连接本地后端')
  const abort = new DOMException('canceled', 'AbortError')
  vi.stubGlobal('fetch', vi.fn(async () => { throw abort }))
  await expect(classificationModels()).rejects.toBe(abort)
})
