import 'fake-indexeddb/auto'
import { FormData as NativeFormData } from 'undici'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Slider from 'primevue/slider'
import { afterEach, expect, test, vi } from 'vitest'
import type { SegmentationParams, SegmentationResult } from '../../src/api/segmentation'
import { experimentDatabase } from '../../src/app/experimentDatabase'
import { clearBackendCache } from '../../src/executors/backend/cache'
import SegmentationPage from '../../src/pages/SegmentationPage.vue'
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

const labels = ['background', 'aeroplane', 'bicycle', 'bird', 'boat', 'bottle', 'bus', 'car', 'cat', 'chair',
  'cow', 'diningtable', 'dog', 'horse', 'motorbike', 'person', 'pottedplant', 'sheep', 'sofa', 'train', 'tvmonitor']
const labelsZh = ['背景', '飞机', '自行车', '鸟', '船', '瓶子', '公交车', '汽车', '猫', '椅子', '牛', '餐桌', '狗',
  '马', '摩托车', '人', '盆栽', '羊', '沙发', '火车', '电视']
const palette = Array.from({ length: 21 }, (_, index) => [index * 8, 255 - index * 8, index * 4])

const methods = [
  { id: 'threshold', name: '阈值分割', family: 'threshold', group: 'traditional', paradigm: 'traditional', labelSpace: 'binary', weightReady: true, dependencyReady: true, availableDevices: ['cpu'] },
  { id: 'watershed', name: '分水岭分割', family: 'watershed', group: 'traditional', paradigm: 'traditional', labelSpace: 'watershed-regions', weightReady: true, dependencyReady: true, availableDevices: ['cpu'] },
  { id: 'color_kmeans', name: '颜色 K-Means', family: 'color-clustering', group: 'traditional', paradigm: 'traditional', labelSpace: 'color-clusters', weightReady: true, dependencyReady: true, availableDevices: ['cpu'] },
  { id: 'deeplabv3_resnet50', name: 'DeepLabV3 (ResNet-50)', family: 'atrous-convolution', group: 'deep', paradigm: 'deep', labelSpace: 'voc-21', weightReady: true, dependencyReady: true, availableDevices: ['cpu'] },
  { id: 'lraspp_mobilenet_v3_large', name: 'LRASPP (MobileNetV3-Large)', family: 'lightweight-semantic', group: 'deep', paradigm: 'deep', labelSpace: 'voc-21', weightReady: true, dependencyReady: true, availableDevices: ['cpu'] },
].map((entry, index) => ({
  ...entry, description: entry.name, parameterCount: 10, stages: [], weightPath: null,
  weightFilename: `${index}.pth`, weightSha256: null, weightUrl: null,
  defaultParams: {}, supportedParams: {},
}))

type Request = { algorithm: string; params: SegmentationParams }

function base(algorithm: string, params: SegmentationParams, overrides: Partial<SegmentationResult> = {}): SegmentationResult {
  return {
    algorithm, name: algorithm, family: 'test', group: 'traditional', paradigm: 'traditional', labelSpace: 'binary',
    backend: 'cpu', deviceFallback: null, params, input: { width: 320, height: 240 },
    classes: [], foregroundShare: 0, allBackground: false, message: null, artifacts: {},
    timingMs: { decodeMs: 1, preprocessMs: 2, inferenceMs: 3, postprocessMs: 4, totalMs: 12 },
    ...overrides,
  }
}

function histogram() {
  return { edges: Array.from({ length: 257 }, (_, index) => index), counts: Array.from({ length: 256 }, () => 4) }
}

function thresholdResult(params: SegmentationParams): SegmentationResult {
  const mode = String(params.mode) as 'fixed' | 'otsu' | 'adaptive'
  const threshold = mode === 'fixed' ? Number(params.threshold) : mode === 'otsu' ? 61 : 0
  const source: Record<string, unknown> = mode === 'adaptive'
    ? {
        mode, kind: 'adaptive', blockSize: Number(params.blockSize), offsetC: Number(params.offsetC),
        localMeanMin: 40, localMeanMax: 200, thresholdMin: 35, thresholdMax: 195, mismatchPixels: 0,
        thresholdMapBase64: png, pixelDataBase64: png,
      }
    : mode === 'otsu'
      ? {
          mode, kind: 'otsu', threshold, varianceAtThreshold: 1500,
          candidates: [{ threshold: 60, variance: 100 }, { threshold: 61, variance: 1500 }, { threshold: 62, variance: 200 }],
        }
      : { mode, kind: 'fixed', threshold }
  const probes = [
    { x: 10, y: 20, gray: 200, threshold: threshold || 100, foreground: true },
    { x: 30, y: 40, gray: 20, threshold: threshold || 100, foreground: false },
  ]
  const classes = [
    { index: 0, label: 'background', labelZh: '背景', color: [0, 0, 0], pixelCount: 300, share: 0.45 },
    { index: 1, label: 'foreground', labelZh: '前景', color: [230, 90, 70], pixelCount: 400, share: 0.55 },
  ]
  return base('threshold', params, {
    classes, foregroundShare: 0.55, labelSpace: 'binary',
    artifacts: {
      gray: { imageBase64: png, histogram: histogram(), stats: { min: 0, max: 255, mean: 120.5, std: 40.2 } },
      source: { ...(source as object), histogram: histogram() } as never,
      mask: { imageBase64: png, foregroundShare: 0.55, probes },
      result: {
        kind: 'binary', originalPreviewBase64: png, maskBase64: png, overlayBase64: png,
        foregroundShare: 0.55, backgroundShare: 0.45, probes, width: 320, height: 240,
        previewWidth: 320, previewHeight: 240, previewScale: 1,
      },
    },
  })
}

function watershedResult(params: SegmentationParams, noSeeds = false): SegmentationResult {
  const seeds = noSeeds ? 0 : 2
  return base('watershed', params, {
    labelSpace: 'watershed-regions', allBackground: noSeeds, foregroundShare: noSeeds ? 0 : 0.6,
    message: noSeeds ? '未生成前景种子：请降低前景种子比例。' : null,
    artifacts: {
      gray: { imageBase64: png, stats: { min: 0, max: 255, mean: 100, std: 20 } },
      binary: { imageBase64: png, otsuThreshold: 128, foregroundShare: 0.6 },
      opened: { imageBase64: png, kernelSize: Number(params.kernelSize), foregroundShare: 0.55 },
      distance: { imageBase64: png, maxDistance: 12.5 },
      seeds: { imageBase64: png, count: seeds, ratio: Number(params.seedRatio) },
      background: { imageBase64: png, iterations: Number(params.dilateIterations) },
      unknown: { imageBase64: png, share: 0.2 },
      markers: { imageBase64: png, count: seeds, note: '标记副本，未知区为 0' },
      boundary: {
        kind: 'regions', originalPreviewBase64: png, boundaryOverlayBase64: png, regionImageBase64: png,
        regionCount: seeds, boundaryPixels: noSeeds ? 0 : 42, width: 320, height: 240,
        previewWidth: 320, previewHeight: 240, previewScale: 1,
      },
    },
  })
}

function clusterCenters(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    index, displayColor: [128, index, 0], color: [20 + index * 20, 100, 200 - index * 10], pixelCount: 100 + index * 10,
    share: 1 / count,
  }))
}

function kmeansResult(params: SegmentationParams): SegmentationResult {
  const count = Number(params.clusters)
  const centers = clusterCenters(count)
  return base('color_kmeans', params, {
    labelSpace: 'color-clusters',
    classes: centers.map(center => ({ ...center, label: `cluster-${center.index}`, labelZh: `颜色簇 ${center.index}` })),
    artifacts: {
      samples: {
        pixelCount: 1000, sampleCount: 40,
        scatter: {
          points: Array.from({ length: 40 }, (_, index) => ({ x: index / 40, y: (index * 7 % 40) / 40, blue: 0.5, cluster: index % count })),
          centers: centers.map(center => ({ index: center.index, x: center.color[0] / 255, y: center.color[1] / 255, blue: center.color[2] / 255 })),
          axes: ['R/255', 'G/255'],
        },
        imageBase64: png,
      },
      clusters: { compactness: 12.5, centers, labelsBase64: png, pseudocolorBase64: png, iterationsMax: 20 },
      regions: {
        kind: 'clusters', pseudocolorBase64: png, originalPreviewBase64: png, regionImageBase64: png, centers,
        width: 320, height: 240, previewWidth: 320, previewHeight: 240, previewScale: 1,
      },
    },
  })
}

function feature(id: string, label: string) {
  return {
    id, label, layerName: id, shape: [64, 8, 8],
    activationSummary: { min: 0, max: 1, mean: 0.4, std: 0.2, activeRatio: 0.5 },
    meanMapBase64: png, topChannelsBase64: png, topChannelIndices: [0, 1, 2, 3],
  }
}

function semanticMask(allBackground = false) {
  const classes = labels.map((label, index) => ({
    index, label, labelZh: labelsZh[index], color: palette[index],
    pixelCount: allBackground ? (index === 0 ? 76800 : 0) : (index === 0 ? 46000 : index === 15 ? 30800 : 0),
    share: allBackground ? (index === 0 ? 1 : 0) : (index === 0 ? 0.6 : index === 15 ? 0.4 : 0),
  }))
  const classMasks: Record<string, string> = allBackground ? { 0: png } : { 0: png, 15: png }
  return {
    kind: 'semantic' as const, classes, palette,
    originalPreviewBase64: png,
    fullMaskBase64: png,
    classMasks,
    edgesBase64: png,
    indexMapBase64: png,
    foregroundShare: allBackground ? 0 : 0.4,
    allBackground,
    width: 320, height: 240, previewWidth: 320, previewHeight: 240,
    message: allBackground ? '本次分割全部为背景，未分出前景类别。' : null,
  }
}

function logitsArtifact() {
  return {
    shape: [1, 21, 65, 65], classCount: 21, categories: labels,
    topClasses: [{ index: 15, label: 'person', labelZh: '人', color: palette[15], pixelCount: 0, share: 0, score: 0.4 },
      { index: 0, label: 'background', labelZh: '背景', color: palette[0], pixelCount: 0, share: 0, score: 0.6 }],
  }
}

function deeplabResult(params: SegmentationParams): SegmentationResult {
  const mask = semanticMask()
  return base('deeplabv3_resnet50', params, {
    name: 'DeepLabV3', family: 'atrous-convolution', group: 'deep', paradigm: 'deep', labelSpace: 'voc-21',
    classes: mask.classes, foregroundShare: 0.4,
    artifacts: {
      preprocess: {
        tensorShape: [3, 520, 693], resizedShape: [1, 3, 520, 693], mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225],
        channelStats: { R: { min: 0, max: 1, mean: 0.4, std: 0.2 }, G: { min: 0, max: 1, mean: 0.4, std: 0.2 }, B: { min: 0, max: 1, mean: 0.4, std: 0.2 } },
        imageBase64: png, sourceWidth: 320, sourceHeight: 240,
      },
      backbone: { stages: [feature('layer1', 'Layer1'), feature('layer2', 'Layer2'), feature('layer3', 'Layer3'), feature('layer4', 'Layer4')] },
      aspp: { branches: Array.from({ length: 5 }, (_, index) => feature(`aspp-${index}`, `ASPP 分支 ${index}`)), atrousRates: [12, 24, 36] },
      projection: feature('project', '拼接投影'),
      logits: logitsArtifact(),
      semantic: mask,
      edge: { edgesBase64: png },
    },
  })
}

function lrasppResult(params: SegmentationParams): SegmentationResult {
  const mask = semanticMask(true)
  return base('lraspp_mobilenet_v3_large', params, {
    name: 'LRASPP', family: 'lightweight-semantic', group: 'deep', paradigm: 'deep', labelSpace: 'voc-21',
    classes: mask.classes, foregroundShare: 0, allBackground: true, message: mask.message,
    artifacts: {
      preprocess: deeplabResult(params).artifacts.preprocess,
      backbone: { stages: [feature('low', '低层特征'), feature('high', '高层特征')] },
      gate: feature('gate', '通道门控'),
      highScores: feature('high-scores', '高层类别响应'),
      lowScores: feature('low-scores', '低层类别响应'),
      fusion: feature('fused', '融合得分'),
      logits: logitsArtifact(),
      semantic: mask,
      edge: { edgesBase64: png },
    },
  })
}

function buildResult(algorithm: string, params: SegmentationParams): SegmentationResult {
  if (algorithm === 'threshold') return thresholdResult(params)
  if (algorithm === 'watershed') return watershedResult(params, Number(params.seedRatio) >= 0.85)
  if (algorithm === 'color_kmeans') return kmeansResult(params)
  if (algorithm === 'deeplabv3_resnet50') return deeplabResult(params)
  return lrasppResult(params)
}

async function mountPage(fetchMock: (url: string, options?: RequestInit) => Promise<Response>) {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('FormData', NativeFormData)
  vi.stubGlobal('crypto', webcrypto)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.stubGlobal('fetch', fetchMock)
  const wrapper = mount(SegmentationPage, {
    attachTo: document.body,
    global: { plugins: [PrimeVue], stubs: { RouterLink: true, teleport: true } },
  })
  await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('穿白色舱外服'))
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
  await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 5000 })
}

async function runStep(wrapper: ReturnType<typeof mount>) {
  await vi.waitFor(() => expect(toolbarButton(wrapper, '单步运行').attributes('disabled')).toBeUndefined())
  await toolbarButton(wrapper, '单步运行').trigger('click')
}

function toggle(wrapper: ReturnType<typeof mount>, text: string) {
  return wrapper.get('.global-controls').findAll('.p-togglebutton').find(button => button.text() === text)!
}

function numberControl(wrapper: ReturnType<typeof mount>, id: string) {
  return wrapper.findAllComponents(NumberParameter).find(control => control.props('spec').id === id)
}

async function selectAlgorithm(wrapper: ReturnType<typeof mount>, label: string, heading: string) {
  await treeItem(wrapper, label).trigger('click')
  await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe(heading))
  await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('穿白色舱外服'))
}

test('阈值/分水岭/颜色聚类共用工作台：模式联动、单步共享、产物与调参', async () => {
  const requests: Request[] = []
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/segmentation/models') {
      return Response.json({
        runtimeAvailable: true, availableDevices: ['cpu'], preferredDevice: 'cpu', mpsFallbackEnabled: false,
        modelDir: 'models', methods,
      })
    }
    if (url === '/api/segmentation/samples') {
      return Response.json([
        { filename: 'astronaut.png', description: '穿白色舱外服的人像', url: '/api/segmentation/samples/astronaut.png', objects: [{ label: 'person', labelZh: '人' }] },
        { filename: 'coffee.png', description: '咖啡杯', url: '/api/segmentation/samples/coffee.png', objects: [{ label: 'cup', labelZh: '杯子' }] },
      ])
    }
    if (url.startsWith('/api/segmentation/samples/')) {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
    }
    const form = options?.body as FormData
    const algorithm = String(form.get('algorithm'))
    const params = JSON.parse(String(form.get('params'))) as SegmentationParams
    requests.push({ algorithm, params })
    return Response.json(buildResult(algorithm, params))
  })

  const wrapper = await mountPage(fetchMock)
  try {
    for (const group of ['传统分割方法', '语义分割模型']) expect(wrapper.text()).toContain(group)
    expect(wrapper.find('[data-node="gray"]').exists()).toBe(true)
    expect(numberControl(wrapper, 'threshold')).toBeDefined()
    expect(numberControl(wrapper, 'blockSize')).toBeUndefined()
    expect(numberControl(wrapper, 'offsetC')).toBeUndefined()

    await runStep(wrapper)
    await runStep(wrapper)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    await runAll(wrapper)
    expect(requests).toHaveLength(1)
    expect(requests[0].params.mode).toBe('fixed')

    await wrapper.get('[data-node="gray"]').trigger('click')
    expect(wrapper.findAll('.histogram span')).toHaveLength(256)
    await wrapper.get('[data-node="source"]').trigger('click')
    expect(wrapper.find('[aria-label="实际阈值位置"]').exists()).toBe(true)
    await wrapper.get('[data-node="mask"]').trigger('click')
    expect(wrapper.findAll('table[aria-label="像素阈值对照"] tbody tr')).toHaveLength(2)
    await wrapper.get('[data-node="binary-result"]').trigger('click')
    expect(wrapper.find('img[alt="二值掩码"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="原图叠加"]').exists()).toBe(true)

    await toggle(wrapper, 'adaptive').trigger('click')
    await vi.waitFor(() => expect(numberControl(wrapper, 'blockSize')).toBeDefined())
    expect(numberControl(wrapper, 'threshold')).toBeUndefined()
    await runAll(wrapper)
    expect(requests.at(-1)!.params.mode).toBe('adaptive')
    await wrapper.get('[data-node="source"]').trigger('click')
    expect(wrapper.find('img[alt="局部阈值图"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('逐像素核对差异 0')

    await toggle(wrapper, 'otsu').trigger('click')
    await runAll(wrapper)
    expect(requests.at(-1)!.params.mode).toBe('otsu')
    await wrapper.get('[data-node="source"]').trigger('click')
    expect(wrapper.find('svg[aria-label="Otsu 类间方差曲线"]').exists()).toBe(true)

    await selectAlgorithm(wrapper, '分水岭分割', '分水岭分割')
    await runAll(wrapper)
    for (const node of ['binary', 'opened', 'distance', 'seeds', 'background', 'unknown', 'markers']) {
      expect(wrapper.find(`[data-node="${node}"]`).exists()).toBe(true)
    }
    await wrapper.get('[data-node="markers"]').trigger('click')
    expect(wrapper.text()).toContain('标记 2 个')
    await wrapper.get('[data-node="seeds"]').trigger('click')
    expect(wrapper.text()).toContain('种子 2 个')
    await wrapper.get('[data-node="regions-result"]').trigger('click')
    expect(wrapper.find('img[alt="分水岭边界叠加"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="分水岭最终区域图"]').exists()).toBe(true)

    const seedRatio = numberControl(wrapper, 'seedRatio')!
    seedRatio.vm.$emit('update:modelValue', 0.9)
    await runAll(wrapper)
    await wrapper.get('[data-node="regions-result"]').trigger('click')
    expect(wrapper.get('section[aria-label="分割结果"]').text()).toContain('未分出前景')
    expect(wrapper.get('section[aria-label="分割结果"]').text()).toContain('未生成前景种子')

    await selectAlgorithm(wrapper, '颜色 K-Means', '颜色 K-Means')
    await runAll(wrapper)
    await wrapper.get('[data-node="samples"]').trigger('click')
    expect(wrapper.findAll('svg[aria-label="RGB 像素散点与簇中心"] circle').length).toBeGreaterThan(20)
    await wrapper.get('[data-node="clusters-result"]').trigger('click')
    expect(wrapper.findAll('table[aria-label="颜色簇中心与像素数"] tbody tr')).toHaveLength(5)
    expect(wrapper.find('img[alt="颜色簇伪彩图"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="簇 0 伪彩"]').exists()).toBe(true)
    const clusters = numberControl(wrapper, 'clusters')!
    clusters.vm.$emit('update:modelValue', 3)
    await runAll(wrapper)
    expect(requests.at(-1)!.params.clusters).toBe(3)
    await wrapper.get('[data-node="clusters-result"]').trigger('click')
    expect(wrapper.findAll('table[aria-label="颜色簇中心与像素数"] tbody tr')).toHaveLength(3)
  } finally {
    wrapper.unmount()
  }
}, 30000)

test('语义模型展示 ASPP/门控分支、类别高亮与同图对照', async () => {
  const requests: Request[] = []
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/segmentation/models') {
      return Response.json({
        runtimeAvailable: true, availableDevices: ['cpu'], preferredDevice: 'cpu', mpsFallbackEnabled: false,
        modelDir: 'models', methods,
      })
    }
    if (url === '/api/segmentation/samples') {
      return Response.json([{ filename: 'astronaut.png', description: '穿白色舱外服的人像', url: '/api/segmentation/samples/astronaut.png', objects: [{ label: 'person', labelZh: '人' }] }])
    }
    if (url.startsWith('/api/segmentation/samples/')) {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
    }
    const form = options?.body as FormData
    const algorithm = String(form.get('algorithm'))
    const params = JSON.parse(String(form.get('params'))) as SegmentationParams
    requests.push({ algorithm, params })
    return Response.json(buildResult(algorithm, params))
  })

  const wrapper = await mountPage(fetchMock)
  try {
    await selectAlgorithm(wrapper, 'DeepLabV3 (ResNet-50)', 'DeepLabV3 (ResNet-50)')
    for (const node of ['layer4', 'aspp0', 'aspp1', 'aspp2', 'aspp3', 'aspp4', 'projection', 'logits']) {
      expect(wrapper.find(`[data-node="${node}"]`).exists()).toBe(true)
    }
    await runAll(wrapper)
    await wrapper.get('[data-node="layer4"]').trigger('click')
    for (const layer of [1, 2, 3, 4]) {
      expect(wrapper.find(`img[alt="Layer${layer}均值热力图"]`).exists()).toBe(true)
    }
    await wrapper.get('[data-node="aspp2"]').trigger('click')
    expect(wrapper.find('img[alt="ASPP 分支 2均值热力图"]').exists()).toBe(true)
    await wrapper.get('[data-node="logits"]').trigger('click')
    expect(wrapper.find('table[aria-label="类别平均得分"]').exists()).toBe(true)
    await wrapper.get('[data-node="semantic-result"]').trigger('click')
    const result = wrapper.get('section[aria-label="语义分割结果"]')
    expect(wrapper.findAll('table[aria-label="类别占比"] tbody tr')).toHaveLength(21)
    expect(wrapper.findAll('table[aria-label="类别占比"] tbody tr')[0].text()).toContain('背景')
    const personRow = wrapper.findAll('table[aria-label="类别占比"] tbody tr')
      .find(row => row.text().includes('人 · person'))!
    await personRow.trigger('click')
    expect(personRow.attributes('aria-pressed')).toBe('true')
    expect(result.text()).toContain('高亮：人')
    const before = requests.length
    const slider = wrapper.findComponent(Slider)
    slider.vm.$emit('update:modelValue', 30)
    await vi.waitFor(() => expect(wrapper.find('.mask-stack img:nth-child(2)').attributes('style')).toContain('opacity: 0.3'))
    expect(requests).toHaveLength(before)
    await wrapper.findAll('button').find(button => button.text() === '清除类别筛选')!.trigger('click')
    expect(personRow.attributes('aria-pressed')).toBe('false')
    const compare = wrapper.get('[aria-label="同图双模型对照"]')
    expect(compare.text()).toContain('运行 LRASPP 后即可对照')

    await selectAlgorithm(wrapper, 'LRASPP (MobileNetV3-Large)', 'LRASPP (MobileNetV3-Large)')
    await runStep(wrapper)
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('部分完成'))
    expect(wrapper.findAll('.compare-card')).toHaveLength(0)
    await runAll(wrapper)
    for (const node of ['low', 'high', 'gate', 'highScores', 'lowScores', 'fusion']) {
      expect(wrapper.find(`[data-node="${node}"]`).exists()).toBe(true)
    }
    await wrapper.get('[data-node="gate"]').trigger('click')
    expect(wrapper.find('img[alt="通道门控均值热力图"]').exists()).toBe(true)
    await wrapper.get('[data-node="semantic-result"]').trigger('click')
    expect(wrapper.get('section[aria-label="语义分割结果"]').text()).toContain('未分出前景')
    const cards = compare.findAll('.compare-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].text()).toContain('前景 40.0%')
    expect(cards[1].text()).toContain('未分出前景')
  } finally {
    wrapper.unmount()
  }
  clearBackendCache()
  const beforeReload = requests.length
  const restored = await mountPage(fetchMock)
  try {
    await vi.waitFor(() => expect(restored.findAll('.compare-card')).toHaveLength(2))
    expect(restored.get('.segmentation-compare').text()).toContain('未分出前景')
    expect(requests).toHaveLength(beforeReload)
  } finally {
    restored.unmount()
  }
}, 30000)

test('迟到响应不串节点，服务恢复后可重试', async () => {
  const requests: Request[] = []
  let releaseDeep: (response: Response) => void = () => {}
  let deferDeep = true
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === '/api/segmentation/models') {
      return Response.json({
        runtimeAvailable: true, availableDevices: ['cpu'], preferredDevice: 'cpu', mpsFallbackEnabled: false,
        modelDir: 'models', methods,
      })
    }
    if (url === '/api/segmentation/samples') {
      return Response.json([{ filename: 'astronaut.png', description: '穿白色舱外服的人像', url: '/api/segmentation/samples/astronaut.png', objects: [{ label: 'person', labelZh: '人' }] }])
    }
    if (url.startsWith('/api/segmentation/samples/')) {
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
    }
    const form = options?.body as FormData
    const algorithm = String(form.get('algorithm'))
    const params = JSON.parse(String(form.get('params'))) as SegmentationParams
    requests.push({ algorithm, params })
    if (algorithm === 'deeplabv3_resnet50' && deferDeep) {
      deferDeep = false
      return new Promise<Response>(resolve => { releaseDeep = resolve })
    }
    return Response.json(buildResult(algorithm, params))
  })

  const wrapper = await mountPage(fetchMock)
  try {
    await selectAlgorithm(wrapper, 'DeepLabV3 (ResNet-50)', 'DeepLabV3 (ResNet-50)')
    await runStep(wrapper)
    await vi.waitFor(() => expect(requests.filter(request => request.algorithm === 'deeplabv3_resnet50')).toHaveLength(1))
    await selectAlgorithm(wrapper, 'LRASPP (MobileNetV3-Large)', 'LRASPP (MobileNetV3-Large)')
    releaseDeep(Response.json(buildResult('deeplabv3_resnet50', {})))
    await runAll(wrapper)
    expect(wrapper.find('[data-node="aspp0"]').exists()).toBe(false)
    expect(wrapper.find('[data-node="gate"]').exists()).toBe(true)
    expect(wrapper.get('.status-line').text()).toContain('处理完成')

    await treeItem(wrapper, '阈值分割').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('阈值分割'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('穿白色舱外服'))
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline') }))
    const run = toolbarButton(wrapper, '运行全部')
    await vi.waitFor(() => expect(run.attributes('disabled')).toBeUndefined())
    await run.trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').text()).toContain('无法连接本地后端'))
  } finally {
    wrapper.unmount()
  }
}, 30000)
