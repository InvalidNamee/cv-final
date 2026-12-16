import { afterEach, expect, test, vi } from 'vitest'
import { detectionModels, detectionSamples, detectImage } from '../../src/api/detection'
import {
  configureDetectionCache, detectionSessionKey, clearBackendCache, detectionImageDigest, fetchCachedDetection, getCachedDetection,
} from '../../src/executors/backend/cache'

function result(algorithm: string, params: Record<string, number | string>) {
  return {
    algorithm, name: algorithm, family: 'test', group: 'traditional', paradigm: 'traditional',
    labelSpace: 'person-hog', backend: 'cpu', deviceFallback: null, params,
    input: { width: 10, height: 10 }, detections: [], detectionCount: 0, candidates: null,
    empty: true, message: '无框', artifacts: {}, timingMs: { decodeMs: 1, preprocessMs: 1, inferenceMs: 1, postprocessMs: 1, totalMs: 4 },
  }
}

afterEach(() => {
  configureDetectionCache()
  clearBackendCache()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('检测样例映射为统一素材并带上目标说明', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json([
    { filename: 'chelsea.png', description: '虎斑猫', url: '/api/detection/samples/chelsea.png', objects: [{ label: 'cat', labelZh: '猫' }] },
  ])))
  const samples = await detectionSamples()
  expect(samples).toEqual([{
    id: 'chelsea.png', name: '虎斑猫', type: 'image', url: '/api/detection/samples/chelsea.png', purpose: '包含 猫',
  }])
  await detectionModels()
})

test('检测请求携带算法、参数与取消信号', async () => {
  const fetchMock = vi.fn(async () => Response.json(result('yolov8n', { scoreThreshold: 0.3 })))
  vi.stubGlobal('fetch', fetchMock)
  const signal = new AbortController().signal
  await detectImage('yolov8n', new Blob(['x']), { scoreThreshold: 0.3, nmsThreshold: 0.5, maxDetections: 4 }, signal)
  const [url, options] = fetchMock.mock.calls[0] as unknown as [string, { body: FormData; signal: AbortSignal }]
  expect(url).toBe('/api/detection')
  expect(options.signal).toBe(signal)
  expect(options.body.get('algorithm')).toBe('yolov8n')
  expect(JSON.parse(String(options.body.get('params')))).toEqual({ scoreThreshold: 0.3, nmsThreshold: 0.5, maxDetections: 4 })
})

test('同一素材与参数共享一次请求，参数变化重新提交', async () => {
  let resolveFirst: (value: Response) => void = () => {}
  const fetchMock = vi.fn(() => new Promise<Response>(resolve => { resolveFirst = resolve }))
  vi.stubGlobal('fetch', fetchMock)
  const image = new Blob(['same-image'])
  const first = fetchCachedDetection('sliding_window_hog', image, { scale: 1.05 })
  const second = fetchCachedDetection('sliding_window_hog', image, { scale: 1.05 })
  expect(fetchMock).toHaveBeenCalledTimes(1)
  resolveFirst(Response.json(result('sliding_window_hog', { scale: 1.05 })))
  const [a, b] = await Promise.all([first, second])
  expect(a.key).toBe(b.key)
  expect(getCachedDetection(a.key).algorithm).toBe('sliding_window_hog')

  vi.stubGlobal('fetch', vi.fn(async () => Response.json(result('sliding_window_hog', { scale: 1.1 }))))
  const changed = await fetchCachedDetection('sliding_window_hog', image, { scale: 1.1 })
  expect(changed.key).not.toBe(a.key)

  const otherImage = new Blob(['other-image'])
  const other = await fetchCachedDetection('sliding_window_hog', otherImage, { scale: 1.05 })
  expect(other.key).not.toBe(a.key)
  expect(await detectionImageDigest(image)).not.toBe(await detectionImageDigest(otherImage))
})

test('迟到响应按参数与素材隔离，不清除后来请求的结果', async () => {
  const pending: ((value: Response) => void)[] = []
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { pending.push(resolve) })))
  const image = new Blob(['late'])
  const slow = fetchCachedDetection('yolov8n', image, { scoreThreshold: 0.2 })
  const fast = fetchCachedDetection('yolov8n', image, { scoreThreshold: 0.8 })
  pending[1](Response.json(result('yolov8n', { scoreThreshold: 0.8 })))
  const fastResult = await fast
  pending[0](Response.json(result('yolov8n', { scoreThreshold: 0.2 })))
  const slowResult = await slow
  expect(slowResult.key).not.toBe(fastResult.key)
  expect(getCachedDetection(fastResult.key).params.scoreThreshold).toBe(0.8)
  expect(getCachedDetection(slowResult.key).params.scoreThreshold).toBe(0.2)
})

test('清理缓存会按算法移除检测结果并允许重新请求', async () => {
  const fetchMock = vi.fn(async () => Response.json(result('fasterrcnn_resnet50_fpn_v2', { scoreThreshold: 0.5 })))
  vi.stubGlobal('fetch', fetchMock)
  const image = new Blob(['cached'])
  const first = await fetchCachedDetection('fasterrcnn_resnet50_fpn_v2', image, { scoreThreshold: 0.5 })
  clearBackendCache(['yolov8n'])
  expect(getCachedDetection(first.key).algorithm).toBe('fasterrcnn_resnet50_fpn_v2')
  clearBackendCache(['fasterrcnn_resnet50_fpn_v2'])
  expect(() => getCachedDetection(first.key)).toThrow('缓存已过期')
  await fetchCachedDetection('fasterrcnn_resnet50_fpn_v2', image, { scoreThreshold: 0.5 })
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

test('服务不可用时给出后端错误并保留取消错误', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ detail: '缺少本地权重' }, { status: 503 })))
  await expect(detectImage('yolov8n', new Blob(['x']), {})).rejects.toThrow('缺少本地权重')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('connection failed') }))
  await expect(detectImage('yolov8n', new Blob(['x']), {})).rejects.toThrow('无法连接本地后端')
  const abort = new DOMException('canceled', 'AbortError')
  vi.stubGlobal('fetch', vi.fn(async () => { throw abort }))
  await expect(detectImage('yolov8n', new Blob(['x']), {})).rejects.toBe(abort)
})

test('检测会话按权重、设备和回退配置隔离', () => {
  const image = new Blob(['same'])
  function key(weightSha256: string, device: string, mpsFallbackEnabled = false) {
    const method = { id: 'yolov8n', weightSha256, weightReady: true, availableDevices: [device] }
    configureDetectionCache({ methods: [method as import('../../src/api/detection').DetectionMethod], mpsFallbackEnabled })
    return detectionSessionKey(method.id, image, {})
  }
  expect(new Set([key('a', 'cpu'), key('b', 'cpu'), key('b', 'mps'), key('b', 'mps', true)]).size).toBe(4)
})

test('没有 SubtleCrypto 时同类型同长度的图片不会误配', async () => {
  vi.stubGlobal('crypto', {})
  const a = new Blob(['abc'], { type: 'image/png' })
  const b = new Blob(['xyz'], { type: 'image/png' })
  expect(await detectionImageDigest(a)).not.toEqual(await detectionImageDigest(b))
  expect(await detectionImageDigest(a)).toEqual(await detectionImageDigest(a))
})
