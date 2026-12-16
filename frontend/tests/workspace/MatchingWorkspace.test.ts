import 'fake-indexeddb/auto'
import { FormData as NativeFormData } from 'undici'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Slider from 'primevue/slider'
import { afterEach, expect, test, vi } from 'vitest'
import FeaturePage from '../../src/pages/FeaturePage.vue'
import type { MatchingResult, PairSample, SiftResult } from '../../src/api/matching'
import { clearBackendCache } from '../../src/executors/backend/cache'

afterEach(() => {
  clearBackendCache()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const sample = {
  id: 'pair',
  title: '纹理图',
  description: '重叠样例',
  imageA: 'a.jpg',
  imageB: 'b.png',
  imageAUrl: '/pair/a',
  imageBUrl: '/pair/b',
} satisfies PairSample

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAIAAAUAAYoz4bQAAAAASUVORK5CYII='
const preview = { count: 19, imageBase64: png }
const result: MatchingResult = {
  backend: 'cpu',
  params: { detector: 'orb', ratioThreshold: 0.8, ransacThreshold: 4, maxMatches: 60 },
  keypointsA: preview,
  keypointsB: preview,
  rawMatchCount: 19,
  goodMatchCount: 15,
  inlierCount: 12,
  inlierRatio: 0.8,
  timingMs: { totalMs: 26 },
  homography: [[1, 0, 20], [0, 1, 0], [0, 0, 1]],
  rawMatchesImageBase64: png,
  inliersImageBase64: png,
  stitchedImageBase64: png,
  warpedBImageBase64: png,
  stitchedSize: { width: 100, height: 90 },
}

const siftResult: SiftResult = {
  backend: 'cpu',
  params: { nfeatures: 200, nOctaveLayers: 3, contrastThreshold: 0.04, edgeThreshold: 10, sigma: 1.6 },
  timingMs: { scaleSpaceMs: 3.2, detectMs: 5.1, renderMs: 2.0, totalMs: 11.4 },
  grayImageBase64: png,
  gaussianPyramidImageBase64: png,
  dogPyramidImageBase64: png,
  keypointsRichImageBase64: png,
  keypointCount: 42,
  keypoints: [{ x: 12.5, y: 24.0, size: 6.4, angle: 135.2, response: 0.0812, octave: 2 }],
  descriptorShape: [42, 128],
  descriptorsPreview: { mean: 18.4, std: 14.2, l2NormMean: 512.0, heatmapImageBase64: png, rows: [] },
}

test('特征页四小类共用统一工作台，匹配 3 步与拼接 5 步支持单步缓存复用、折叠与 422/离线错误提示', async () => {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('FormData', NativeFormData)
  vi.stubGlobal('crypto', webcrypto)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  let state = 200
  const requests: { path: string; params: unknown; inputs: FormDataEntryValue[] }[] = []
  vi.stubGlobal('fetch', vi.fn(async (raw: string, options?: RequestInit) => {
    if (raw === '/api/matching/samples') return Response.json([sample])
    if (raw.startsWith('/pair/')) return new Response(new Uint8Array([123]), { headers: { 'content-type': 'image/png' } })
    if (raw === '/api/matching/sift') {
      const payload = options?.body as FormData
      requests.push({
        path: raw,
        params: JSON.parse(String(payload.get('params'))),
        inputs: payload.getAll('image'),
      })
      if (state === 0) throw new TypeError('offline')
      return state === 200 ? Response.json(siftResult) : Response.json({ detail: '参数错误' }, { status: state })
    }
    if (raw.startsWith('/api/matching/')) {
      const payload = options?.body as FormData
      requests.push({
        path: raw,
        params: JSON.parse(String(payload.get('params'))),
        inputs: [...payload.getAll('imageA'), ...payload.getAll('imageB')],
      })
      if (state === 0) throw new TypeError('offline')
      return state === 200 ? Response.json(result) : Response.json({ detail: '有效匹配点不足' }, { status: state })
    }
    return new Response('demo', { headers: { 'content-type': 'image/png' } })
  }))

  const wrapper = mount(FeaturePage, {
    attachTo: document.body,
    global: { plugins: [PrimeVue], stubs: { RouterLink: true, teleport: true } },
  })
  try {
    for (const group of ['角点与局部特征', '纹理与梯度', '汇聚与聚类', '特征匹配与拼接']) expect(wrapper.text()).toContain(group)
    const treeItem = (label: string) => wrapper.findAll('.p-tree-node-content')
      .find(node => node.find('.tree-node-text').text() === label)!
    const toolbarButton = (label: string) => wrapper.findAll('.work-toolbar button')
      .find(node => node.text().includes(label))!
    const runAll = async () => {
      await vi.waitFor(() => expect(toolbarButton('运行全部').attributes('disabled')).toBeUndefined())
      await toolbarButton('运行全部').trigger('click')
    }
    const runStep = async () => {
      await vi.waitFor(() => expect(toolbarButton('单步运行').attributes('disabled')).toBeUndefined())
      await toolbarButton('单步运行').trigger('click')
    }

    await treeItem('特征点匹配').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('纹理图'))
    expect(wrapper.get('h1').text()).toBe('特征点匹配')
    expect(wrapper.find('aside[aria-label="全局控件"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="detect-keypoints"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="ratio-match"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="estimate-homography"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="图像 A"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="图像 B"]').exists()).toBe(true)
    expect(requests).toHaveLength(0)

    await wrapper.findAll('.p-selectbutton button').find(node => node.text() === 'orb')!.trigger('click')
    wrapper.getComponent(Slider).vm.$emit('update:modelValue', 0.8)

    // Stepping through all 3 steps executes only 1 HTTP call
    await runStep()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('部分完成'))
    await runStep()
    await vi.waitFor(() => expect(wrapper.find('[data-node="raw-matches"]').classes()).toContain('state-ready'))
    await runStep()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'))

    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ path: '/api/matching/match', params: { detector: 'orb', ratioThreshold: 0.8 } })
    expect(requests[0].inputs).toHaveLength(2)
    expect(wrapper.get('.work-toolbar').text()).toContain('本地后端 · CPU')
    await wrapper.get('[data-node="inliers"]').trigger('click')
    expect(wrapper.find('img[alt="RANSAC 内外点对照图"]').exists()).toBe(true)
    expect(wrapper.findAll('table[aria-label="3×3 单应性矩阵"] td')).toHaveLength(9)
    expect(wrapper.find('ul.wb-list').exists()).toBe(true)
    // Verify 3-part headings and parameter explanations in 原理
    expect(wrapper.findAll('.wb-detail-heading').map(el => el.text())).toEqual(['原理', '代码', '可视化'])
    expect(wrapper.get('[aria-label="步骤讲解"] [aria-label="原理"]').text()).toContain('ransacThreshold')
    expect(wrapper.get('[aria-label="步骤讲解"] [aria-label="原理"]').text()).toContain('maxMatches')

    // Switch to 5-step feature-stitch with collapsible Stage 1
    await treeItem('图像拼接').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('图像拼接'))
    await vi.waitFor(() => expect(wrapper.find('[data-stage-collapse="matching-geometry"]').exists()).toBe(true))
    expect(wrapper.find('[data-stage-collapse="matching-geometry"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="perspective-warp"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="blend-panorama"]').exists()).toBe(true)
    await wrapper.get('[data-node="detect-keypoints"]').trigger('click')
    expect(wrapper.get('[aria-label="步骤讲解"] [aria-label="原理"]').text()).toContain('detector')
    await wrapper.get('[data-node="ratio-match"]').trigger('click')
    expect(wrapper.get('[aria-label="步骤讲解"] [aria-label="原理"]').text()).toContain('ratioThreshold')
    await wrapper.get('[data-node="blend-panorama"]').trigger('click')
    expect(wrapper.get('[aria-label="步骤讲解"] [aria-label="原理"]').text()).toContain('blendMode')

    await wrapper.get('[data-stage-collapse="matching-geometry"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-node="stage:matching-geometry"]').exists()).toBe(true))
    await wrapper.get('[data-stage-expand="matching-geometry"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-node="detect-keypoints"]').exists()).toBe(true))

    await wrapper.findAll('.p-selectbutton button').find(node => node.text() === 'average')!.trigger('click')
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'))
    expect(requests).toHaveLength(2)
    expect(requests.at(-1)).toMatchObject({ path: '/api/matching/stitch', params: { blendMode: 'average' } })
    expect(wrapper.find('img[alt="融合全景"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="图 B 透视变换"]').exists()).toBe(true)

    state = 422
    await wrapper.findAll('.p-selectbutton button').find(node => node.text() === 'feather')!.trigger('click')
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain('有效匹配点不足'))
    state = 0
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain('无法连接本地后端'))

    // Test single-image SIFT 4-step pipeline in '角点与局部特征'
    state = 200
    await treeItem('SIFT 特征').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('SIFT 特征'))
    expect(wrapper.findAll('aside[aria-label="全局控件"] .field-desc')).toHaveLength(5)
    for (const op of ['build-gray', 'build-scale-space', 'detect-sift-kp', 'encode-sift-desc']) {
      await vi.waitFor(() => expect(wrapper.find(`[data-node="${op}"]`).exists()).toBe(true))
      expect(wrapper.find(`[data-node="${op}"]`).exists()).toBe(true)
    }
    const beforeSift = requests.length
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'))
    expect(requests.length - beforeSift).toBe(1)
    expect(requests.at(-1)).toMatchObject({ path: '/api/matching/sift' })
    await wrapper.get('[data-node="sift-scale-space"]').trigger('click')
    expect(wrapper.find('img[alt="首组多尺度高斯模糊金字塔"]').exists()).toBe(true)
    expect(wrapper.find('img[alt="相邻尺度高斯差分（DoG）响应图"]').exists()).toBe(true)
    await wrapper.get('[data-node="sift-keypoints"]').trigger('click')
    expect(wrapper.find('table[aria-label="SIFT 高响应关键点明细"]').exists()).toBe(true)
    await wrapper.get('[data-node="sift-descriptors"]').trigger('click')
    expect(wrapper.find('img[alt*="128 维梯度方向描述子热力图"]').exists()).toBe(true)
    expect(wrapper.get('.step-detail').text()).toContain('描述子矩阵 42 × 128')
  } finally {
    wrapper.unmount()
  }
})
