import { afterEach, expect, test, vi } from 'vitest'
import { segmentationModels, segmentationSamples, segmentImage } from '../../src/api/segmentation'
import {
  configureSegmentationCache, segmentationVersion, clearBackendCache, detectionImageDigest, fetchCachedSegmentation, getCachedSegmentation,
  segmentationSessionKey,
} from '../../src/executors/backend/cache'

function result(algorithm: string, params: Record<string, number | string>) {
  return {
    algorithm, name: algorithm, family: 'test', group: 'traditional', paradigm: 'traditional',
    labelSpace: 'binary', backend: 'cpu', deviceFallback: null, params,
    input: { width: 10, height: 10 }, classes: [], foregroundShare: 0.5, allBackground: false,
    message: null, artifacts: {}, timingMs: { decodeMs: 1, preprocessMs: 1, inferenceMs: 1, postprocessMs: 1, totalMs: 4 },
  }
}

afterEach(() => {
  configureSegmentationCache()
  clearBackendCache()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('分割样例映射为统一素材并带上目标说明', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([
    { filename: 'astronaut.png', description: '宇航员', url: '/api/segmentation/samples/astronaut.png', objects: [{ label: 'person', labelZh: '人' }] },
  ])))
  const samples = await segmentationSamples()
  expect(samples).toEqual([{
    id: 'astronaut.png', name: '宇航员', type: 'image', url: '/api/segmentation/samples/astronaut.png', purpose: '包含 人',
  }])
  await segmentationModels()
})

test('分割请求携带算法、参数与取消信号', async () => {
  const fetchMock = vi.fn(async () => Response.json(result('threshold', { mode: 'otsu' })))
  vi.stubGlobal('fetch', fetchMock)
  const signal = new AbortController().signal
  await segmentImage('threshold', new Blob(['x']), { mode: 'otsu', threshold: 127, blockSize: 31, offsetC: 5 }, signal)
  const [url, options] = fetchMock.mock.calls[0] as unknown as [string, { body: FormData; signal: AbortSignal }]
  expect(url).toBe('/api/segmentation')
  expect(options.signal).toBe(signal)
  expect(options.body.get('algorithm')).toBe('threshold')
  expect(JSON.parse(String(options.body.get('params')))).toEqual({ mode: 'otsu', threshold: 127, blockSize: 31, offsetC: 5 })
})

test('同一素材与参数共享一次分割请求，参数与素材变化重新提交', async () => {
  let resolveFirst: (value: Response) => void = () => {}
  const fetchMock = vi.fn(() => new Promise<Response>(resolve => { resolveFirst = resolve }))
  vi.stubGlobal('fetch', fetchMock)
  const image = new Blob(['same-image'])
  const first = fetchCachedSegmentation('threshold', image, { mode: 'fixed', threshold: 127 })
  const second = fetchCachedSegmentation('threshold', image, { mode: 'fixed', threshold: 127 })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  resolveFirst(Response.json(result('threshold', { mode: 'fixed', threshold: 127 })))
  const [a, b] = await Promise.all([first, second])
  expect(a.key).toBe(b.key)
  expect(segmentationSessionKey('threshold', image, { mode: 'fixed', threshold: 127 })).toBe(a.key)
  expect(getCachedSegmentation(a.key).algorithm).toBe('threshold')

  vi.stubGlobal('fetch', vi.fn(async () => Response.json(result('threshold', { mode: 'fixed', threshold: 90 }))))
  const changed = await fetchCachedSegmentation('threshold', image, { mode: 'fixed', threshold: 90 })
  expect(changed.key).not.toBe(a.key)
  const otherImage = new Blob(['other-image'])
  const other = await fetchCachedSegmentation('threshold', otherImage, { mode: 'fixed', threshold: 127 })
  expect(other.key).not.toBe(a.key)
  expect(await detectionImageDigest(image)).not.toBe(await detectionImageDigest(otherImage))
})

test('迟到响应按参数隔离，缓存清理允许重新请求', async () => {
  const pending: ((value: Response) => void)[] = []
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { pending.push(resolve) })))
  const image = new Blob(['late'])
  const slow = fetchCachedSegmentation('threshold', image, { mode: 'fixed', threshold: 30 })
  const fast = fetchCachedSegmentation('threshold', image, { mode: 'otsu' })
  pending[1](Response.json(result('threshold', { mode: 'otsu' })))
  const fastResult = await fast
  pending[0](Response.json(result('threshold', { mode: 'fixed', threshold: 30 })))
  const slowResult = await slow
  expect(slowResult.key).not.toBe(fastResult.key)
  expect(getCachedSegmentation(fastResult.key).params.mode).toBe('otsu')
  clearBackendCache(['threshold'])
  expect(() => getCachedSegmentation(fastResult.key)).toThrow('缓存已过期')
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(result('threshold', { mode: 'otsu' }))))
  await fetchCachedSegmentation('threshold', image, { mode: 'otsu' })
})

test('服务不可用时给出后端错误并保留取消错误', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ detail: '缺少本地权重' }, { status: 503 })))
  await expect(segmentImage('deeplabv3_resnet50', new Blob(['x']), {})).rejects.toThrow('缺少本地权重')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('connection failed') }))
  await expect(segmentImage('threshold', new Blob(['x']), {})).rejects.toThrow('无法连接本地后端')
  const abort = new DOMException('canceled', 'AbortError')
  vi.stubGlobal('fetch', vi.fn(async () => { throw abort }))
  await expect(segmentImage('threshold', new Blob(['x']), {})).rejects.toBe(abort)
})

test('权重、可用设备和回退设置同时隔离分割会话与运行历史', () => {
  const image = new Blob(['a'])
  const id = 'deeplabv3_resnet50'
  function keys(weightSha256: string, device: string, mpsFallbackEnabled = false) {
    configureSegmentationCache({
      methods: [{ id, weightSha256, availableDevices: [device], weightReady: true }], mpsFallbackEnabled,
    })
    return [segmentationSessionKey(id, image, {}), segmentationVersion(id, '1.0.0')]
  }
  const variants = [keys('a', 'cpu'), keys('b', 'cpu'), keys('b', 'mps'), keys('b', 'mps', true)]
  for (const i of [0, 1]) expect(new Set(variants.map(pair => pair[i])).size).toBe(4)
})
