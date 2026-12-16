import 'fake-indexeddb/auto'
import { FormData as NativeFormData } from 'undici'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, expect, test, vi } from 'vitest'
import type { DetectionParams, DetectionResult } from '../../src/api/detection'
import { experimentDatabase } from '../../src/app/experimentDatabase'
import { clearBackendCache } from '../../src/executors/backend/cache'
import DetectionPage from '../../src/pages/DetectionPage.vue'
import NumberParameter from '../../src/controls/number/NumberParameter.vue'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAYoz4bQAAAAASUVORK5CYII='

afterEach(async () => {
  clearBackendCache()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  await experimentDatabase.close()
  await new Promise<void>(resolve => {
    const request = indexedDB.deleteDatabase('cv-experiments')
    request.onsuccess = () => resolve()
    request.onerror = () => resolve()
    request.onblocked = () => resolve()
  })
})

const methods = [
  { id: 'sliding_window_hog', name: '滑窗 HOG + SVM', paradigm: 'traditional', group: 'traditional', dependencyReady: true, availableDevices: ['cpu'], weightReady: true },
  { id: 'selective_search', name: '选择性搜索', paradigm: 'traditional', group: 'traditional', dependencyReady: true, availableDevices: ['cpu'], weightReady: true },
  { id: 'fasterrcnn_resnet50_fpn_v2', name: 'Faster R-CNN (ResNet-50 FPN V2)', paradigm: 'deep', group: 'deep', dependencyReady: true, availableDevices: ['cpu'], weightReady: true },
  { id: 'yolov8n', name: 'YOLOv8n', paradigm: 'deep', group: 'deep', dependencyReady: true, availableDevices: ['cpu'], weightReady: true },
].map((entry, index) => ({
  ...entry, family: 'test', description: entry.name, labelSpace: 'test', parameterCount: 10, stages: [],
  weightPath: null, weightFilename: `${index}.pth`, weightSha256: null, weightUrl: null,
  defaultParams: { scoreThreshold: 0.5, nmsThreshold: 0.5, maxDetections: 20 },
  supportedParams: {},
}))

type Request = { algorithm: string; params: DetectionParams }

function feature(id: string, label: string) {
  return {
    id, label, layerName: id, shape: [64, 8, 8],
    activationSummary: { min: 0, max: 1, mean: 0.4, std: 0.2, activeRatio: 0.5 },
    meanMapBase64: png, topChannelsBase64: png, topChannelIndices: [0, 1, 2, 3],
  }
}

function overlay(boxes: number[][]) {
  return {
    imageBase64: png, width: 320, height: 240, previewWidth: 320, previewHeight: 240,
    previewScale: 1, boxes,
  }
}

function base(algorithm: string, params: DetectionParams): DetectionResult {
  return {
    algorithm, name: algorithms[algorithm], family: 'test', group: 'traditional', paradigm: 'traditional',
    labelSpace: 'person-hog', backend: 'cpu', deviceFallback: null, params,
    input: { width: 320, height: 240 }, detections: [], detectionCount: 0, candidates: null,
    empty: true, message: null, artifacts: {},
    timingMs: { decodeMs: 1, preprocessMs: 2, inferenceMs: 3, postprocessMs: 4, totalMs: 10 },
  }
}

const algorithms: Record<string, string> = {
  sliding_window_hog: '滑窗 HOG + SVM', selective_search: '选择性搜索',
  fasterrcnn_resnet50_fpn_v2: 'Faster R-CNN', yolov8n: 'YOLOv8n',
}

function personDetection(score = 0.7) {
  return { box: [20, 30, 120, 210] as [number, number, number, number], classIndex: 0, label: 'person', labelZh: '行人', score }
}

function catDetection(score = 0.9) {
  return { box: [5, 8, 300, 210] as [number, number, number, number], classIndex: 15, label: 'cat', labelZh: '猫', score }
}

function slidingResult(params: DetectionParams, empty = false): DetectionResult {
  const result = base('sliding_window_hog', params)
  const detections = empty ? [] : [personDetection()]
  return {
    ...result,
    detections,
    detectionCount: detections.length,
    empty,
    message: empty ? '未保留行人框：可降低分数阈值。' : null,
    artifacts: {
      pyramid: {
        levels: [{ scale: 1, width: 320, height: 240, windows: 12, candidates: 2 }, { scale: 1.05, width: 304, height: 228, windows: 8, candidates: 1 }],
        workScale: 1, workWidth: 320, workHeight: 240, windowSize: [64, 128], scaleStep: 1.05, maxLevels: 40, imageBase64: png,
      },
      windows: { total: 20, candidates: 3, winStride: 16, windowSize: [64, 128], blockStride: 8, imageBase64: png, shownWindows: 20 },
      hog: {
        box: [20, 30, 64, 128], score: 0.7, descriptorLength: 3780, blockCount: 105, mean: 0.2, l2Norm: 12.5,
        histogram: Array.from({ length: 9 }, (_, index) => index / 45),
        binLabels: Array.from({ length: 9 }, (_, index) => `${index * 20}°–${index * 20 + 20}°`),
        windowImageBase64: png,
      },
      scores: {
        threshold: Number(params.scoreThreshold), candidateCount: 3, positiveCount: 5,
        histogram: { edges: Array.from({ length: 25 }, (_, index) => index / 10 - 1), counts: Array.from({ length: 24 }, () => 3) },
        topScores: [0.7, 0.6, 0.5],
      },
      nms: { before: 4, after: detections.length, iouThreshold: Number(params.nmsThreshold), beforeImageBase64: png, afterImageBase64: png },
      overlay: overlay(detections.map(entry => entry.box)),
    },
  }
}

function selectiveResult(params: DetectionParams): DetectionResult {
  const result = base('selective_search', params)
  const quality = params.strategy === 'quality'
  return {
    ...result,
    group: 'traditional', labelSpace: 'region-proposals', empty: false,
    candidates: { total: 28, shown: 10, boxes: Array.from({ length: 10 }, (_, index) => [index * 5, 4, 40, 60]) },
    artifacts: {
      segmentation: {
        imageBase64: png, regionCount: 12, strategy: String(params.strategy), workScale: 1,
        preset: {
          sigma: 0.8, kValues: quality ? [150, 300, 450, 600, 750] : [150, 300, 450],
          imageSpaces: quality ? ['HSV', 'Lab', '灰度', 'H 通道', 'RGB-I'] : ['HSV', 'Lab'],
          strategies: ['颜色', '填充', '纹理', '尺寸'],
        },
        initial: { k: 150, minSize: 100 },
      },
      merge: {
        candidateTotal: 28, strategy: String(params.strategy), strategies: ['颜色', '填充', '纹理', '尺寸'],
        kValues: quality ? [150, 300, 450, 600, 750] : [150, 300, 450], imageSpaces: quality ? ['HSV', 'Lab', '灰度', 'H 通道', 'RGB-I'] : ['HSV', 'Lab'],
      },
      candidates: {
        imageBase64: png, total: 28, shown: 10, maxCandidates: Number(params.maxCandidates), previewWidth: 320, previewHeight: 240,
        boxes: Array.from({ length: 10 }, (_, index) => [index * 5, 4, 40, 60]),
      },
      overlay: { ...overlay([]), total: 28, shown: 10 },
    },
  }
}

function fasterResult(params: DetectionParams, empty = false): DetectionResult {
  const result = base('fasterrcnn_resnet50_fpn_v2', params)
  const detections = empty ? [] : [catDetection()]
  return {
    ...result,
    name: 'Faster R-CNN', group: 'deep', paradigm: 'deep', labelSpace: 'coco-80',
    detections, detectionCount: detections.length, empty, message: empty ? '本次没有框通过分数阈值。' : null,
    artifacts: {
      preprocess: {
        tensorShape: [3, 240, 320], resizedShape: [1, 3, 800, 1066], mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225],
        channelStats: { R: { min: 0, max: 1, mean: 0.4, std: 0.2 }, G: { min: 0, max: 1, mean: 0.4, std: 0.2 }, B: { min: 0, max: 1, mean: 0.4, std: 0.2 } },
        minSize: 800, maxSize: 1333,
      },
      backbone: { stages: [feature('layer1', 'Layer1'), feature('layer2', 'Layer2'), feature('layer3', 'Layer3'), feature('layer4', 'Layer4')], residualStages: 4 },
      fpn: { levels: [feature('fpn-0', 'P2'), feature('fpn-1', 'P3'), feature('fpn-2', 'P4'), feature('fpn-3', 'P5'), feature('fpn-pool', 'P6')], outputChannels: 256, resize: { minSize: 800, maxSize: 1333 } },
      rpn: {
        proposalCount: 120, anchorCount: 24000, anchorsPerLocation: [3, 3, 3, 3, 3], anchorSizes: [[32], [64]], anchorAspectRatios: [[0.5, 1, 2]],
        scoreThreshold: 0, nmsThreshold: 0.7, postNmsTopN: 1000, preNmsTopN: 2000, topObjectness: [0.9, 0.8],
        imageBase64: png, boxes: [[4, 5, 60, 90]],
      },
      roi: { pooledShape: [120, 256, 7, 7], proposalCount: 120, spatialSize: [7, 7], channels: 256, summary: feature('roi', 'RoIAlign'), headFeature: feature('head', '全连接') },
      cls: { proposalCount: 120, classCount: 80, positiveCount: 4, positiveRatio: 0.03, topScores: [{ proposalIndex: 1, classIndex: 15, label: 'cat', labelZh: '猫', score: 0.92 }] },
      reg: { proposalCount: 120, stats: { meanAbs: 0.2, maxAbs: 1.3, decodedField: '分类别框回归偏移 (dx, dy, dw, dh)' }, sample: [[0.1, 0.2, 0.3, 0.4]], sources: [{ proposalIndex: 7, classIndex: 15, label: "cat", labelZh: "猫", score: 0.92 }] },
      nms: { before: 4, keptIndices: [1, 3], after: detections.length, iouThreshold: Number(params.nmsThreshold), scoreThreshold: Number(params.scoreThreshold), beforeImageBase64: png, afterImageBase64: png },
      overlay: overlay(detections.map(entry => entry.box)),
    },
  }
}

function yoloResult(params: DetectionParams, empty = false): DetectionResult {
  const result = base('yolov8n', params)
  const detections = empty ? [] : [catDetection(0.88)]
  return {
    ...result,
    name: 'YOLOv8n', group: 'deep', paradigm: 'deep', labelSpace: 'coco-80',
    detections, detectionCount: detections.length, empty, message: empty ? '本次没有框通过分数阈值。' : null,
    artifacts: {
      preprocess: { scale: 2, pad: [0, 80] as [number, number], inputShape: [640, 640], imageBase64: png },
      backbone: { stages: [feature('yolo-layer-0', 'Conv'), feature('yolo-layer-2', 'C2f'), feature('yolo-layer-4', 'C2f-4'), feature('yolo-layer-6', 'C2f-6'), feature('yolo-layer-8', 'C2f'), feature('yolo-layer-9', 'SPPF')] },
      topDown: { stages: [feature('yolo-layer-12', 'C2f-12'), feature('yolo-layer-15', 'C2f-15')] },
      bottomUp: { stages: [feature('yolo-layer-18', 'C2f-18'), feature('yolo-layer-21', 'C2f-21')] },
      heads: {
        scales: [
          { id: 'P3', stride: 8, grid: [80, 80], anchors: 6400, meanScore: 0.001, maxScore: 0.01, aboveThreshold: 0, boxDistances: [4, 3, 4, 3] },
          { id: 'P4', stride: 16, grid: [40, 40], anchors: 1600, meanScore: 0.01, maxScore: 0.1, aboveThreshold: 2, boxDistances: [5, 4, 5, 4] },
          { id: 'P5', stride: 32, grid: [20, 20], anchors: 400, meanScore: 0.2, maxScore: 0.88, aboveThreshold: 7, boxDistances: [6, 4, 5, 4] },
        ],
        classes: 80, anchorFree: true, area: { small: 8, medium: 16, large: 32 },
      },
      nms: { before: 9, after: detections.length, iouThreshold: Number(params.nmsThreshold), scoreThreshold: Number(params.scoreThreshold), beforeImageBase64: png, afterImageBase64: png },
      overlay: overlay(detections.map(entry => entry.box)),
    },
  }
}

function buildResult(algorithm: string, params: DetectionParams, empty = false): DetectionResult {
  if (algorithm === 'sliding_window_hog') return slidingResult(params, empty)
  if (algorithm === 'selective_search') return selectiveResult(params)
  if (algorithm === 'fasterrcnn_resnet50_fpn_v2') return fasterResult(params, empty)
  return yoloResult(params, empty)
}

async function mountPage(fetchMock: (url: string, options?: RequestInit) => Promise<Response>) {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('FormData', NativeFormData)
  vi.stubGlobal('crypto', webcrypto)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  const wrapper = mount(DetectionPage, {
    attachTo: document.body,
    global: { plugins: [PrimeVue], stubs: { RouterLink: true, teleport: true } },
  })
  await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
  return wrapper
}

function treeItem(wrapper: ReturnType<typeof mount>, label: string) {
  return wrapper.findAll('.p-tree-node-content').find(node => node.find('.tree-node-text').text() === label)!
}

function toolbarButton(wrapper: ReturnType<typeof mount>, label: string) {
  return wrapper.findAll('.work-toolbar button').find(node => node.text().includes(label))!
}

async function runAll(wrapper: ReturnType<typeof mount>) {
  await vi.waitFor(() => expect(toolbarButton(wrapper, '运行全部').attributes('disabled')).toBeUndefined())
  await toolbarButton(wrapper, '运行全部').trigger('click')
  await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 4000 })
}

async function runAll2(wrapper: ReturnType<typeof mount>, alert: string) {
  const run = toolbarButton(wrapper, '运行全部')
  await vi.waitFor(() => expect(run.attributes('disabled')).toBeUndefined())
  await run.trigger('click')
  await vi.waitFor(() => expect(wrapper.find('[role="alert"]').text()).toContain(alert), { timeout: 4000 })
}

async function runStep(wrapper: ReturnType<typeof mount>) {
  await vi.waitFor(() => expect(toolbarButton(wrapper, '单步运行').attributes('disabled')).toBeUndefined())
  await toolbarButton(wrapper, '单步运行').trigger('click')
}

test('检测页复用统一工作台：单步共享请求、调参失效、候选框与深度分支产物', async () => {
  const requests: Request[] = []
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/detection/models') {
      return Response.json({
        runtimeAvailable: true, yoloAvailable: true, selectiveSearchAvailable: true, availableDevices: ['cpu'],
        preferredDevice: 'cpu', mpsFallbackEnabled: false, modelDir: 'models', methods,
      })
    }
    if (url === '/api/detection/samples') {
      return Response.json([
        { filename: 'chelsea.png', description: '虎斑猫', url: '/api/detection/samples/chelsea.png', objects: [{ label: 'cat', labelZh: '猫' }] },
        { filename: 'astronaut.png', description: '宇航员', url: '/api/detection/samples/astronaut.png', objects: [{ label: 'person', labelZh: '人' }] },
      ])
    }
    if (url === '/api/detection') {
      const form = options?.body as FormData
      const algorithm = String(form.get('algorithm'))
      const params = JSON.parse(String(form.get('params'))) as DetectionParams
      requests.push({ algorithm, params })
      const empty = algorithm === 'yolov8n' && Number(params.scoreThreshold) >= 0.9
      return Response.json(buildResult(algorithm, params, empty))
    }
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
  })

  const wrapper = await mountPage(fetchMock)
  try {
    for (const group of ['传统检测方法', '深度检测模型']) expect(wrapper.text()).toContain(group)
    expect(wrapper.find('[data-node="pyramid"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="detections"]').exists()).toBe(true)

    await runStep(wrapper)
    await runStep(wrapper)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    await runAll(wrapper)
    expect(requests).toHaveLength(1)

    await wrapper.get('[data-node="pyramid"]').trigger('click')
    expect(wrapper.get('[aria-label="步骤讲解"]').text()).toContain('金字塔缩放步长')
    expect(wrapper.findAll('table[aria-label="尺度金字塔层级"] tbody tr')).toHaveLength(2)
    await wrapper.get('[data-node="windows"]').trigger('click')
    expect(wrapper.text()).toContain('采样窗口 20')
    expect(wrapper.text()).toContain('步幅 16 px')
    await wrapper.get('[data-node="scores"]').trigger('click')
    expect(wrapper.text()).toContain('阈值 0.5')
    await wrapper.get('[data-node="hog"]').trigger('click')
    expect(wrapper.findAll('ol[aria-label="HOG 方向能量直方图"] li')).toHaveLength(9)
    await wrapper.get('[data-node="nms"]').trigger('click')
    expect(wrapper.find('img[alt="抑制前的候选框"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="抑制后的最终框"]').exists()).toBe(true)
    await wrapper.get('[data-node="detections"]').trigger('click')
    expect(wrapper.find('img[alt="检测框叠加图"]').exists()).toBe(true)
    expect(wrapper.findAll('table[aria-label="检测框明细"] tbody tr')).toHaveLength(1)
    expect(wrapper.text()).toContain('行人 · person')

    const threshold = wrapper.findAllComponents(NumberParameter).find(control => control.props('spec').id === 'scoreThreshold')!
    threshold.vm.$emit('update:modelValue', 0.9)
    await runAll(wrapper)
    expect(requests).toHaveLength(2)
    expect(requests[1].params.scoreThreshold).toBe(0.9)

    await treeItem(wrapper, '选择性搜索').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('选择性搜索'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    await runAll(wrapper)
    await wrapper.get('[data-node="segmentation"]').trigger('click')
    expect(wrapper.find('img[alt="初始过分割标签图"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('个初始区域')
    await wrapper.get('[data-node="candidates"]').trigger('click')
    const output = wrapper.get('section[aria-label="候选区域"]')
    expect(output.text()).toContain('候选总数 28')
    expect(wrapper.find('table[aria-label="候选框坐标"] thead').text()).not.toContain('置信度')
    expect(wrapper.findAll('table[aria-label="候选框坐标"] tbody tr')).toHaveLength(10)
    expect(output.text()).toContain('不计入检测结果')

    const qualityToggle = wrapper.get('.global-controls').findAll('.p-togglebutton')
      .find(button => button.text() === 'quality')!
    await qualityToggle.trigger('click')
    await runAll(wrapper)
    expect(requests.at(-1)!.params.strategy).toBe('quality')
    await wrapper.get('[data-node="segmentation"]').trigger('click')
    expect(wrapper.text()).toContain('k 150 / 300 / 450 / 600 / 750')

    await treeItem(wrapper, 'Faster R-CNN (ResNet-50 FPN V2)').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toContain('Faster R-CNN'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    await vi.waitFor(() => expect(wrapper.find('[data-node="fr-fpn"]').exists()).toBe(true))
    for (const node of ['layer1', 'layer2', 'layer3', 'layer4', 'fpn', 'rpn', 'roi', 'cls', 'reg']) {
      expect(wrapper.find(`[data-node="${node}"]`).exists()).toBe(true)
    }
    await runAll(wrapper)
    await wrapper.get('[data-node="reg"]').trigger('click')
    expect(wrapper.get('table[aria-label="框回归偏移样本"]').text()).toContain('#7 猫')
    await wrapper.get('[data-node="nms"]').trigger('click')
    expect(wrapper.text()).toContain('抑制前 4')
    expect(wrapper.text()).toContain('抑制后 2')
    expect(wrapper.text()).toContain('最终 1')
    await wrapper.get('[data-node="fpn"]').trigger('click')
    expect(wrapper.find('img[alt="P2均值热力图"]').exists()).toBe(true)
    await wrapper.get('[data-node="rpn"]').trigger('click')
    expect(wrapper.find('img[alt="前若干区域提议框"]').exists()).toBe(true)
    await wrapper.get('[data-node="cls"]').trigger('click')
    expect(wrapper.find('table[aria-label="区域提议分类分数"]').exists()).toBe(true)
    expect(wrapper.get('[aria-label="同图双模型对照"]').text()).toContain('运行 YOLOv8n 后即可对照')

    await treeItem(wrapper, 'YOLOv8n').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('YOLOv8n'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    await runStep(wrapper)
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('部分完成'))
    expect(wrapper.findAll('.compare-card')).toHaveLength(0)
    await runAll(wrapper)
    await wrapper.get('[data-node="backbone"]').trigger('click')
    expect(wrapper.text()).toContain('SPPF')
    for (const layer of [4, 6, 12, 15, 18, 21]) {
      await wrapper.get(`[data-node="y${layer}"]`).trigger('click')
      expect(wrapper.find(`img[alt="C2f-${layer}均值热力图"]`).exists()).toBe(true)
    }
    await wrapper.get('[data-node="heads"]').trigger('click')
    expect(wrapper.findAll('table[aria-label="三尺度预测响应"] tbody tr')).toHaveLength(3)
    expect(wrapper.findAll('table[aria-label="三尺度预测响应"] tbody tr')[0].text()).toContain('P3')
    await wrapper.get('[data-node="nms"]').trigger('click')
    expect(wrapper.find('img[alt="抑制前的候选框"]').exists()).toBe(true)

    const compare = wrapper.get('[aria-label="同图双模型对照"]')
    expect(compare.findAll('.compare-card')).toHaveLength(2)
    expect(compare.text()).toContain('检测 1 个')
    expect(compare.text()).toContain('分数阈值')

    const yoloThreshold = wrapper.findAllComponents(NumberParameter).find(control => control.props('spec').id === 'scoreThreshold')!
    yoloThreshold.vm.$emit('update:modelValue', 0.9)
    await runAll(wrapper)
    await wrapper.get('[data-node="detections"]').trigger('click')
    expect(wrapper.get('section[aria-label="检测结果"]').text()).toContain('未检出目标')
    expect(wrapper.findAll('table[aria-label="检测框明细"]')).toHaveLength(0)
  } finally {
    wrapper.unmount()
  }
  clearBackendCache()
  const beforeReload = requests.length
  const restored = await mountPage(fetchMock)
  try {
    await vi.waitFor(() => expect(restored.findAll('.compare-card')).toHaveLength(2))
    expect(restored.get('.detection-compare').text()).toContain('未检出目标')
    expect(requests).toHaveLength(beforeReload)
  } finally {
    restored.unmount()
  }
}, 30000)

test('切换算法时丢弃迟到响应，服务恢复后可重新运行', async () => {
  const requests: Request[] = []
  let releaseFaster: (response: Response) => void = () => {}
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/detection/models') {
      return Response.json({
        runtimeAvailable: true, yoloAvailable: true, selectiveSearchAvailable: true, availableDevices: ['cpu'],
        preferredDevice: 'cpu', mpsFallbackEnabled: false, modelDir: 'models', methods,
      })
    }
    if (url === '/api/detection/samples') {
      return Response.json([{ filename: 'chelsea.png', description: '虎斑猫', url: '/api/detection/samples/chelsea.png', objects: [{ label: 'cat', labelZh: '猫' }] }])
    }
    if (url === '/api/detection') {
      const form = options?.body as FormData
      const algorithm = String(form.get('algorithm'))
      const params = JSON.parse(String(form.get('params'))) as DetectionParams
      requests.push({ algorithm, params })
      if (algorithm === 'fasterrcnn_resnet50_fpn_v2') {
        return new Promise<Response>(resolve => { releaseFaster = resolve })
      }
      return Response.json(buildResult(algorithm, params))
    }
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
  })

  const wrapper = await mountPage(fetchMock)
  try {
    await treeItem(wrapper, 'Faster R-CNN (ResNet-50 FPN V2)').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toContain('Faster R-CNN'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    await runStep(wrapper)
    await vi.waitFor(() => expect(requests).toHaveLength(1))

    await treeItem(wrapper, 'YOLOv8n').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('YOLOv8n'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    releaseFaster(Response.json(buildResult('fasterrcnn_resnet50_fpn_v2', { scoreThreshold: 0.5 })))
    await runAll(wrapper)
    expect(wrapper.find('[data-node="fr-rpn"]').exists()).toBe(false)
    expect(wrapper.find('[data-node="heads"]').exists()).toBe(true)
    expect(wrapper.get('.status-line').text()).toContain('处理完成')

    await treeItem(wrapper, '滑窗 HOG + SVM').trigger('click')
    vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
      if (url === '/api/detection') throw new TypeError('offline')
      return fetchMock(url, options)
    }))
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('滑窗 HOG + SVM'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    await runAll2(wrapper, '无法连接本地后端')
  } finally {
    wrapper.unmount()
  }
}, 30000)
