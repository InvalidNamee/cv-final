import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import { createWorkbenchRouter } from '../../src/app/router'
import PipelineGraph from '../../src/workspace/pipeline/PipelineGraph.vue'
import TrackingArchitecture from '../../src/workspace/tracking/TrackingArchitecture.vue'
import { controlOwnerForArch } from '../../src/workspace/tracking/trackingExplanation'
import { colorForTrack } from '../../src/workspace/tracking/overlayDraw'
import { trackingProjection } from '../../src/workspace/tracking/trackingPipeline'
import TrackingPage from '../../src/pages/TrackingPage.vue'
import * as trackingApi from '../../src/api/tracking'

vi.mock('../../src/api/tracking', () => ({
  trackingModels: vi.fn(),
  trackingSamples: vi.fn(),
  createTrackingSession: vi.fn(),
  processTrackingFrame: vi.fn(),
  resetTrackingSession: vi.fn(),
  deleteTrackingSession: vi.fn(),
}))

const DEFAULT_CATALOG: trackingApi.TrackingCatalog = {
  backend: 'cpu',
  availableDevices: ['cpu'],
  modelDir: '/tmp/models',
  detectors: [
    {
      id: 'yunet',
      name: 'YuNet (FaceDetectorYN)',
      paradigm: 'deep',
      description: '轻量级单阶段 Anchor-Free 人脸检测网络',
      supportsLandmarks: true,
      weightReady: true,
      weightPath: '/tmp/models/face_detection_yunet_2023mar.onnx',
      weightFilename: 'face_detection_yunet_2023mar.onnx',
      weightSha256: 'abc',
      prepareCommand: 'uv run --no-sync python -m tracking.prepare_models',
    },
    {
      id: 'haar',
      name: 'Viola-Jones Haar 级联',
      paradigm: 'traditional',
      description: 'Haar 级联检测器',
      supportsLandmarks: false,
      weightReady: true,
      weightPath: null,
      weightFilename: null,
      weightSha256: null,
      prepareCommand: null,
    },
  ],
  trackers: [
    { id: 'bytetrack', name: 'ByteTrack', description: '双阶段关联' },
    { id: 'sort', name: 'SORT', description: '单阶段关联' },
  ],
  defaultParams: {
    detector: 'yunet',
    tracker: 'bytetrack',
    scoreThreshold: 0.6,
    lowScoreThreshold: 0.2,
    iouThreshold: 0.3,
    maxAge: 20,
    detectInterval: 1,
  },
  supportedParams: {},
}

const DEFAULT_SAMPLES: trackingApi.TrackingSample[] = [
  {
    filename: 'single_face_real.mp4',
    title: '单人实拍转头',
    description: '真实单人正面与左右转头实拍视频',
    source: 'https://github.com/intel-iot-devkit/sample-videos/raw/master/head-pose-face-detection-female.mp4',
    author: 'Intel IoT DevKit',
    license: 'CC-BY-4.0',
    durationSec: 10,
    url: '/api/tracking/samples/single_face_real.mp4',
  },
  {
    filename: 'multi_face_real.mp4',
    title: '多人实拍互动',
    description: '真实双人同框与转头实拍视频',
    source: 'https://github.com/intel-iot-devkit/sample-videos/raw/master/head-pose-face-detection-female-and-male.mp4',
    author: 'Intel IoT DevKit',
    license: 'CC-BY-4.0',
    durationSec: 9.5,
    url: '/api/tracking/samples/multi_face_real.mp4',
  },
]

const SAMPLE_FRAME_RESULT: trackingApi.TrackingFrameResult = {
  sessionId: 'sess-1',
  frameIndex: 1,
  imageSize: { width: 640, height: 360 },
  detector: 'yunet',
  tracker: 'bytetrack',
  backend: 'cpu',
  predictedOnly: false,
  detectionCount: 1,
  activeTrackCount: 1,
  totalIds: 1,
  timingMs: { decodeMs: 2.1, detectMs: 11.4, trackMs: 1.5, totalMs: 15.0 },
  tracks: [
    {
      trackId: 1,
      box: [180, 90, 120, 140],
      score: 0.94,
      landmarks: [
        [215, 135],
        [265, 135],
        [240, 165],
        [220, 195],
        [260, 195],
      ],
      state: 'active',
      age: 3,
      hits: 3,
      center: [240, 160],
      trail: [[235, 160], [240, 160]],
    },
  ],
}

function stubCanvas2d() {
  const ctx = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    strokeRect: vi.fn(),
    fillRect: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    fillText: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    setLineDash: vi.fn(),
    measureText: vi.fn(() => ({ width: 56 })),
  } as unknown as CanvasRenderingContext2D

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => {
    callback(new Blob(['jpeg'], { type: 'image/jpeg' }))
  })
  return ctx
}

describe('TrackingPage 实时人脸追踪工作台（双分组四架构 + 实时演示）', () => {
  let canvasCtx: ReturnType<typeof stubCanvas2d>

  beforeEach(() => {
    vi.clearAllMocks()
    canvasCtx = stubCanvas2d()

    vi.mocked(trackingApi.trackingModels).mockResolvedValue(DEFAULT_CATALOG)
    vi.mocked(trackingApi.trackingSamples).mockResolvedValue(DEFAULT_SAMPLES)
    vi.mocked(trackingApi.createTrackingSession).mockResolvedValue({
      sessionId: 'sess-1',
      backend: 'cpu',
      params: {
        detector: 'yunet',
        tracker: 'bytetrack',
        scoreThreshold: 0.6,
        lowScoreThreshold: 0.2,
        iouThreshold: 0.3,
        maxAge: 20,
        detectInterval: 1,
      },
    })
    vi.mocked(trackingApi.processTrackingFrame).mockResolvedValue(SAMPLE_FRAME_RESULT)
    vi.mocked(trackingApi.resetTrackingSession).mockResolvedValue({ sessionId: 'sess-1', reset: true })
    vi.mocked(trackingApi.deleteTrackingSession).mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function mountTrackingPage(item: 'yunet' | 'haar' | 'bytetrack' | 'sort' | 'demo' = 'demo') {
    return mount(TrackingPage, {
      props: { item },
      attachTo: document.body,
      global: {
        plugins: [PrimeVue],
        stubs: { teleport: true, PipelineGraph: true },
      },
    })
  }

  test('/experiments/tracking 重定向至 /yunet，左侧双分组导航跳转 5 子路由并校验无效地址', async () => {
    const router = createWorkbenchRouter(createMemoryHistory())
    await router.push('/experiments/tracking')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/experiments/tracking/yunet')

    await router.push('/experiments/tracking/unknown-arch')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('not-found'))

    await router.push('/experiments/tracking/yunet')
    const wrapper = mount({ template: '<RouterView />' }, {
      attachTo: document.body,
      global: {
        plugins: [router, PrimeVue],
        stubs: { teleport: true, PipelineGraph: true },
      },
    })
    await flushPromises()

    const sidebar = wrapper.get('[aria-label="追踪模块导航栏"]')
    expect(sidebar.text()).toContain('人脸检测')
    expect(sidebar.text()).toContain('目标追踪')
    expect(sidebar.findAll('nav button').map(b => b.text().trim())).toEqual([
      'YuNet', 'Viola-Jones Haar', 'ByteTrack', 'SORT', '实时演示',
    ])

    // YuNet 架构页：无视频，有独立流程图与高分阈值（无模型切换器与追踪参数）
    expect(wrapper.find('video').exists()).toBe(false)
    expect(wrapper.find('[aria-label="人脸检测器"]').exists()).toBe(false)
    expect(wrapper.find('#tracking-score').exists()).toBe(true)
    expect(wrapper.find('#tracking-low-score').exists()).toBe(false)
    expect(wrapper.find('#tracking-iou').exists()).toBe(false)

    // 切至 ByteTrack 路由：展示独立追踪流程图与高低分/IoU/maxAge/detectInterval
    await sidebar.findAll('nav button').find(b => b.text().trim() === 'ByteTrack')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/experiments/tracking/bytetrack')
    expect(wrapper.get('h1').text()).toBe('ByteTrack')
    expect(wrapper.find('#tracking-low-score').exists()).toBe(true)
    expect(wrapper.find('#tracking-iou').exists()).toBe(true)

    // 切至实时演示路由：隐藏架构图，显示视频舞台、轨迹明细与完整模型切换器
    await sidebar.findAll('nav button').find(b => b.text().trim() === '实时演示')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/experiments/tracking/demo')
    expect(wrapper.find('[aria-label="网络与追踪架构"]').exists()).toBe(false)
    expect(wrapper.find('video').exists()).toBe(true)
    expect(wrapper.find('[aria-label="人脸检测器"]').exists()).toBe(true)

    // 离开演示切回 SORT 架构路由：自动清理会话并聚焦 SORT 参数（隐藏 lowScore）
    await sidebar.findAll('nav button').find(b => b.text().trim() === 'SORT')!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/experiments/tracking/sort')
    expect(trackingApi.deleteTrackingSession).toHaveBeenCalledWith('sess-1', true)
    expect(wrapper.find('#tracking-low-score').exists()).toBe(false)
    expect(wrapper.find('#tracking-iou').exists()).toBe(true)

    wrapper.unmount()
  })

  test('窄屏下通过左侧抽屉切换子路由且桌面左侧栏支持折叠', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({
      matches: true,
      media: '(max-width: 980px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))

    const router = createWorkbenchRouter(createMemoryHistory())
    await router.push('/experiments/tracking/haar')
    await flushPromises()

    const wrapper = mount({ template: '<RouterView />' }, {
      attachTo: document.body,
      global: {
        plugins: [router, PrimeVue],
        stubs: {
          teleport: true,
          PipelineGraph: true,
          Drawer: {
            props: ['visible', 'header'],
            template: '<div v-if="visible" data-test="mobile-drawer"><h2>{{ header }}</h2><slot /></div>',
          },
        },
      },
    })
    await flushPromises()

    expect(wrapper.find('[aria-label="追踪模块导航栏"]').exists()).toBe(false)
    await wrapper.get('[aria-label="打开追踪模块导航"]').trigger('click')
    await flushPromises()

    const drawer = wrapper.get('[data-test="mobile-drawer"]')
    await drawer.findAll('button').find(b => b.text().trim() === '实时演示')!.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/experiments/tracking/demo')
    expect(wrapper.find('[data-test="mobile-drawer"]').exists()).toBe(false)
    expect(wrapper.find('video').exists()).toBe(true)

    wrapper.unmount()
  })

  test('四架构节点可视化内置示例演算并随右侧参数实时重算', async () => {
    // 1. YuNet 调节 scoreThreshold 从 0.60 降至 0.50，C4 从低于阈值变为保留输出
    const yunetWrapper = mountTrackingPage('yunet')
    await flushPromises()
    const yunetViz = yunetWrapper.get('.ex-root')
    expect(yunetViz.text()).toContain('示例演算')
    expect(yunetViz.text()).toContain('C4 · 半遮挡偏转人脸')
    expect(yunetViz.text()).toContain('低于阈值')

    yunetWrapper.get('[data-control="scoreThreshold"]').getComponent({ name: 'Slider' }).vm.$emit('update:modelValue', 0.5)
    await flushPromises()
    expect(yunetWrapper.get('.ex-root').text()).not.toContain('低于阈值')
    yunetWrapper.unmount()

    // 2. Haar 积分图计算与合并筛选
    const haarWrapper = mountTrackingPage('haar')
    await flushPromises()
    const haarGraph = haarWrapper.getComponent(PipelineGraph)
    haarGraph.vm.$emit('select', 'integral')
    await flushPromises()
    expect(haarWrapper.get('.ex-root').text()).toContain('830')
    haarGraph.vm.$emit('select', 'merge')
    await flushPromises()
    expect(haarWrapper.get('.ex-root').text()).toContain('保留输出')
    haarWrapper.unmount()

    // 3. ByteTrack vs SORT 共用 #2 遮挡 (0.32) 样例：ByteTrack 随 lowScoreThreshold 实时改变挽救结论，SORT 直接丢弃
    const byteWrapper = mountTrackingPage('bytetrack')
    await flushPromises()
    const byteGraph = byteWrapper.getComponent(PipelineGraph)
    byteGraph.vm.$emit('select', 'rescue')
    await flushPromises()
    expect(byteWrapper.get('.ex-root').text()).toContain('挽救成功')

    byteWrapper.get('[data-control="lowScoreThreshold"]').getComponent({ name: 'Slider' }).vm.$emit('update:modelValue', 0.4)
    await flushPromises()
    expect(byteWrapper.get('.ex-root').text()).toContain('未挽救')
    byteWrapper.unmount()

    const sortWrapper = mountTrackingPage('sort')
    await flushPromises()
    expect(sortWrapper.get('.ex-root').text()).toContain('SORT 无低分补配阶段')
    sortWrapper.unmount()
  })

  test('架构路由参数栏折叠、同色高亮与阶段跳转不发起后端推理', async () => {
    const wrapper = mountTrackingPage('bytetrack')
    await flushPromises()

    const graph = wrapper.getComponent(PipelineGraph)
    const plan = graph.props('projection')
    const toggle = wrapper.get('[aria-controls="tracking-params"]')
    await toggle.trigger('click')
    expect(wrapper.get('#tracking-params').isVisible()).toBe(false)
    await toggle.trigger('click')
    expect(wrapper.get('#tracking-params').isVisible()).toBe(true)

    for (const key of ['scoreThreshold', 'lowScoreThreshold', 'iouThreshold', 'maxAge', 'detectInterval']) {
      const id = controlOwnerForArch('bytetrack', key)!
      graph.vm.$emit('select', id)
      await flushPromises()
      const control = wrapper.get('[data-control="' + key + '"]')
      expect(control.classes()).toContain('is-selected')
      expect(control.attributes('data-operation')).toBe(id)
      expect(control.attributes('style')).toContain(plan.graph.find(op => op.id === id)!.color)
      expect(wrapper.get('.explain-desc').text()).toContain(key)
    }

    expect(trackingApi.processTrackingFrame).not.toHaveBeenCalled()
    expect(trackingApi.resetTrackingSession).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  test('演示路由初始化内置示例与轨迹明细，切换 SORT 时隐藏低分恢复阈值', async () => {
    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    expect(wrapper.text()).toContain('内置短视频')
    expect(wrapper.text()).toContain('上传视频')
    expect(wrapper.text()).toContain('本地摄像头')
    expect(wrapper.text()).toContain('实时轨迹明细')
    expect(wrapper.text()).toContain('低分恢复阈值')
    expect(wrapper.find('[aria-label="网络与追踪架构"]').exists()).toBe(false)

    const videoEl = wrapper.get('video').element as HTMLVideoElement
    expect(videoEl.getAttribute('src')).toBe('/api/tracking/samples/single_face_real.mp4')
    expect(wrapper.text()).toContain('单人实拍转头')
    expect(wrapper.text()).toContain('多人实拍互动')
    expect(trackingApi.createTrackingSession).toHaveBeenCalledTimes(1)

    const sortButton = wrapper.get('#tracking-params').findAll('button').find(btn => btn.text().trim() === 'SORT')
    await sortButton!.trigger('click')
    await flushPromises()

    expect(wrapper.find('#tracking-low-score').exists()).toBe(false)
    expect(trackingApi.resetTrackingSession).toHaveBeenCalledWith('sess-1')
    wrapper.unmount()
  })

  test('YuNet 权重缺失时提示并支持一键切换为 Haar 检测器', async () => {
    vi.mocked(trackingApi.trackingModels).mockResolvedValue({
      ...DEFAULT_CATALOG,
      detectors: [
        { ...DEFAULT_CATALOG.detectors[0], weightReady: false },
        DEFAULT_CATALOG.detectors[1],
      ],
    })

    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    expect(wrapper.text()).toContain('YuNet 权重缺失')
    const switchBtn = wrapper.findAll('button').find(btn => btn.text().includes('切换为 Haar 检测器'))
    await switchBtn!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('YuNet 权重缺失，无法执行当前检测')
    expect(wrapper.text()).toContain('Haar 检测器仅输出人脸包围框')
    wrapper.unmount()
  })

  test('摄像头权限被拒时输出可读中文错误，且在卸载时清理轨道与会话', async () => {
    const stopMock = vi.fn()
    const fakeStream = {
      getTracks: () => [{ stop: stopMock }],
    } as unknown as MediaStream

    const getUserMediaMock = vi.fn()
      .mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'))
      .mockResolvedValueOnce(fakeStream)

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    })

    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    await wrapper.findAll('button').find(btn => btn.text().trim() === '本地摄像头')!.trigger('click')
    await flushPromises()

    const startCamBtn = wrapper.findAll('button').find(btn => btn.text().trim() === '开启摄像头')
    await startCamBtn!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('摄像头权限被拒绝')

    await startCamBtn!.trigger('click')
    await flushPromises()

    wrapper.unmount()
    expect(stopMock).toHaveBeenCalledTimes(1)
    expect(trackingApi.deleteTrackingSession).toHaveBeenCalledWith('sess-1', true)
  })

  test('播放视频帧更新实时轨迹明细，seeked 与 ended 重置会话', async () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    const video = wrapper.get('video')
    const videoEl = video.element as HTMLVideoElement
    let isPaused = true
    Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(videoEl, 'videoWidth', { configurable: true, value: 640 })
    Object.defineProperty(videoEl, 'videoHeight', { configurable: true, value: 360 })
    Object.defineProperty(videoEl, 'paused', { configurable: true, get: () => isPaused })
    Object.defineProperty(videoEl, 'ended', { configurable: true, value: false })
    videoEl.play = vi.fn(() => {
      isPaused = false
      return Promise.resolve()
    })

    const rafMock = vi.mocked(window.requestAnimationFrame)
    await wrapper.findAll('button').find(btn => btn.text().trim() === '开始追踪')!.trigger('click')
    rafMock.mock.calls[0]?.[0]!(0)
    await flushPromises()

    expect(trackingApi.processTrackingFrame).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('#1')
    expect(wrapper.text()).toContain('0.94')
    expect(wrapper.text()).toContain('[180, 90, 120, 140]')

    const row = wrapper.get('tbody tr')
    const expected = document.createElement('span')
    expected.style.color = colorForTrack(1)
    expect((row.get('strong').element as HTMLElement).style.color).toBe(expected.style.color)

    await video.trigger('seeked')
    await flushPromises()
    expect(trackingApi.resetTrackingSession).toHaveBeenCalledWith('sess-1')

    await video.trigger('ended')
    await flushPromises()
    expect(trackingApi.resetTrackingSession).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })

  test('切换模型后忽略迟到响应，下一帧采用热调值并展示缓冲轨迹', async () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    const video = wrapper.get('video').element as HTMLVideoElement
    Object.defineProperties(video, {
      readyState: { value: 4 }, paused: { value: false }, ended: { value: false },
    })
    let resolve!: (frame: trackingApi.TrackingFrameResult) => void
    vi.mocked(trackingApi.processTrackingFrame).mockReturnValueOnce(new Promise(done => { resolve = done }))
    await wrapper.get('video').trigger('play')
    const tick = () => vi.mocked(window.requestAnimationFrame).mock.calls.at(-1)![0](0)
    tick()
    await flushPromises()

    await wrapper.get('#tracking-params').findAll('button').find(b => b.text() === 'SORT')!.trigger('click')
    resolve(SAMPLE_FRAME_RESULT)
    await flushPromises()
    expect(wrapper.find('tbody').exists()).toBe(false)

    wrapper.get('[data-control="iouThreshold"]').getComponent({ name: 'Slider' }).vm.$emit('update:modelValue', 0.45)
    await flushPromises()
    vi.mocked(trackingApi.processTrackingFrame).mockResolvedValueOnce({
      ...SAMPLE_FRAME_RESULT, tracker: 'sort', activeTrackCount: 0,
      tracks: [{ ...SAMPLE_FRAME_RESULT.tracks[0], state: 'lost' }],
    })
    tick()
    await flushPromises()
    expect(vi.mocked(trackingApi.processTrackingFrame).mock.calls.at(-1)![2]).toMatchObject({ tracker: 'sort', iouThreshold: 0.45 })
    expect(wrapper.get('tbody').text()).toContain('丢失缓冲')
    wrapper.unmount()
  })

  test('首次上传文件后立即启用播放并在卸载时释放地址', async () => {
    const revoke = vi.fn()
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = () => 'blob:tracking-test'
      static revokeObjectURL = revoke
    })
    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    const button = (label: string) => wrapper.findAll('button').find(b => b.text() === label)!
    await button('上传视频').trigger('click')
    await flushPromises()
    expect(button('开始追踪').element.disabled).toBe(true)

    const input = wrapper.get('input[type=file]')
    Object.defineProperty(input.element, 'files', { value: [new File(['video'], 'clip.mp4', { type: 'video/mp4' })] })
    await input.trigger('change')
    await flushPromises()
    expect(wrapper.get('video').attributes('src')).toBe('blob:tracking-test')
    expect(button('开始追踪').element.disabled).toBe(false)

    wrapper.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:tracking-test')
  })

  test('TrackingArchitecture 在无 arch 传入时保留实时帧状态展示兼容路径', async () => {
    const wrapper = mount(TrackingArchitecture, {
      props: {
        modelValue: 'predict',
        projection: trackingProjection('haar', 'sort', true),
        values: {
          detector: 'haar', tracker: 'sort', scoreThreshold: 0.6,
          lowScoreThreshold: 0.2, iouThreshold: 0.3, maxAge: 20, detectInterval: 2,
          trailLength: 24, showLandmarks: true, showTrails: true, floorScore: 0.6,
        },
        result: {
          ...SAMPLE_FRAME_RESULT,
          detector: 'haar', tracker: 'sort', predictedOnly: true, detectionCount: 0,
        },
      },
      global: { plugins: [PrimeVue], stubs: { PipelineGraph: true } },
    })

    const graph = wrapper.getComponent(PipelineGraph)
    expect(graph.props('statusLabels')?.match).toBe('已跳过')
    expect(wrapper.text()).toContain('纯预测')
    wrapper.unmount()
  })

  test('四个架构页的全部数据节点均预填静态预览图且文件完整存在', async () => {
    const arches = ['yunet', 'haar', 'bytetrack', 'sort'] as const
    for (const arch of arches) {
      const wrapper = mountTrackingPage(arch)
      await flushPromises()

      const graph = wrapper.getComponent(PipelineGraph)
      const plan = graph.props('projection')
      const refs = graph.props('refs') as Record<string, { locator: string }>
      const store = graph.props('store')
      const labels = graph.props('statusLabels') as Record<string, string>

      const dataIds = new Set<string>()
      for (const node of plan.inputs) dataIds.add(node.id)
      for (const node of plan.outputs) dataIds.add(node.id)
      for (const op of plan.graph) {
        for (const input of op.inputs) dataIds.add(input.data.id)
        for (const output of op.outputs) dataIds.add(output.data.id)
      }

      expect(dataIds.size).toBeGreaterThan(0)
      for (const id of dataIds) {
        expect(refs[id], `${arch}:${id}`).toBeDefined()
        const artifact = store.read(refs[id] as never)
        const val = artifact.value as { kind: string; url: string }
        expect(val.kind).toBe('image-url')
        expect(existsSync(resolve('public', val.url.slice(1))), val.url).toBe(true)
        expect(labels[id]).toBeTruthy()
      }
      expect(wrapper.text()).toContain('示例演算')
      wrapper.unmount()
    }
  })

  test('摄像头支持暂停定格观看最后一帧、重绘叠加层并可在暂停态恢复或卸载释放', async () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const stopMock = vi.fn()
    const fakeStream = {
      getTracks: () => [{ stop: stopMock }],
    } as unknown as MediaStream

    const getUserMediaMock = vi.fn().mockResolvedValue(fakeStream)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    })

    const wrapper = mountTrackingPage('demo')
    await flushPromises()

    const videoEl = wrapper.get('video').element as HTMLVideoElement
    let isPaused = true
    Object.defineProperty(videoEl, 'readyState', { configurable: true, value: 4 })
    Object.defineProperty(videoEl, 'videoWidth', { configurable: true, value: 640 })
    Object.defineProperty(videoEl, 'videoHeight', { configurable: true, value: 360 })
    Object.defineProperty(videoEl, 'paused', { configurable: true, get: () => isPaused })
    Object.defineProperty(videoEl, 'ended', { configurable: true, value: false })
    videoEl.play = vi.fn(() => {
      isPaused = false
      return Promise.resolve()
    })
    videoEl.pause = vi.fn(() => {
      isPaused = true
    })

    await wrapper.findAll('button').find(btn => btn.text().trim() === '本地摄像头')!.trigger('click')
    await flushPromises()
    await wrapper.findAll('button').find(btn => btn.text().trim() === '开启摄像头')!.trigger('click')
    await flushPromises()

    vi.mocked(window.requestAnimationFrame).mock.calls[0]?.[0]!(0)
    await flushPromises()
    expect(wrapper.text()).toContain('#1')

    vi.mocked(trackingApi.resetTrackingSession).mockClear()
    await wrapper.findAll('button').find(btn => btn.text().trim() === '暂停画面')!.trigger('click')
    await flushPromises()

    expect(videoEl.pause).toHaveBeenCalledTimes(1)
    expect(stopMock).not.toHaveBeenCalled()
    expect(trackingApi.resetTrackingSession).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('已暂停 · 定格最后一帧')

    const prevDrawCalls = vi.mocked(canvasCtx.strokeRect).mock.calls.length
    await wrapper.get('input[aria-label="显示历史中心轨迹"]').setValue(false)
    await flushPromises()
    expect(vi.mocked(canvasCtx.strokeRect).mock.calls.length).toBeGreaterThan(prevDrawCalls)

    await wrapper.findAll('button').find(btn => btn.text().trim() === '继续追踪')!.trigger('click')
    await flushPromises()
    expect(getUserMediaMock).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).not.toContain('已暂停 · 定格最后一帧')

    await wrapper.findAll('button').find(btn => btn.text().trim() === '暂停画面')!.trigger('click')
    await flushPromises()

    wrapper.unmount()
    expect(stopMock).toHaveBeenCalledTimes(1)
    expect(trackingApi.deleteTrackingSession).toHaveBeenCalledWith('sess-1', true)
  })
})
