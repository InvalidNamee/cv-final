import 'fake-indexeddb/auto'
import { FormData as NativeFormData } from 'undici'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import ToggleSwitch from 'primevue/toggleswitch'
import { afterEach, expect, test, vi } from 'vitest'
import type { ClassificationModel, ClassificationParams, ClassificationResult, ModelGroup } from '../../src/api/classification'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { acceptsParameter } from '../../src/core/pipeline/resolve'
import { clearBackendCache } from '../../src/executors/backend/cache'
import ClassificationPage from '../../src/pages/ClassificationPage.vue'
import { resolvePipelineSession } from '../../src/stores/run-store'
import { highlightCode } from '../../src/workspace/inspector/codeHighlight'
import MediaPickerDialog from '../../src/workspace/toolbar/MediaPickerDialog.vue'

afterEach(() => {
  clearBackendCache()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const methods: [string, string, ModelGroup][] = [
  ['bow_svm', '视觉词袋 + SVM', 'traditional'],
  ['hog_svm', 'HOG + SVM', 'traditional'],
  ['lbp_color_tree', 'LBP 与颜色 + 决策树', 'traditional'],
  ['alexnet', 'AlexNet', 'classic-cnn'],
  ['vgg16', 'VGG-16', 'classic-cnn'],
  ['googlenet', 'GoogLeNet', 'classic-cnn'],
  ['resnet18', 'ResNet-18', 'modern'],
  ['mobilenet_v3_large', 'MobileNetV3-Large', 'modern'],
  ['vit_b_16', 'ViT-B/16', 'modern'],
]

const cat = { classIndex: 281, label: 'tabby', labelZh: '虎斑猫', logit: 6, score: 0.6 }
const fish = { classIndex: 0, label: 'tench', labelZh: '丁鲷', logit: 3, score: 0.3 }
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAIAAAUAAYoz4bQAAAAASUVORK5CYII='
const stats = { min: 0, max: 1, mean: 0.5, std: 0.3 }
const byChannel = { R: stats, G: stats, B: stats }

const models: ClassificationModel[] = methods.map(([id, name, group]) => ({
  id,
  name,
  group,
  description: name,
  family: 'example',
  paradigm: group === 'traditional' ? 'traditional' : 'deep',
  labelSpace: group === 'traditional' ? 'imagenette-10' : 'imagenet-1k',
  classes: [fish],
  availableDevices: ['cpu'],
  weightReady: id !== 'vgg16',
  weightPath: name,
  weightSha256: null,
  weightFilename: name,
  weights: 'example',
  inputSize: 224,
  parameterCount: 10,
  stages: [],
  defaultParams: { topK: 5 },
  supportedParams: {},
}))

function makeDetailFeature(id: string) {
  return {
    id,
    label: id,
    layerName: id,
    shape: [1, 4, 2, 2],
    activationSummary: { ...stats, activeRatio: 0.5 },
    meanMapBase64: png,
    topChannelsBase64: png,
    topChannelIndices: [0, 1, 2, 3],
  }
}

const googlenetKeys = [
  'stem_conv1', 'stem_maxpool1', 'stem_conv2', 'stem_conv3', 'stem_maxpool2',
  ...['3a', '3b', '4a', '4b', '4c', '4d', '4e', '5a', '5b'].flatMap(b => [
    `${b}_b1`, `${b}_b2_reduce`, `${b}_b2_conv`, `${b}_b3_reduce`, `${b}_b3_conv`, `${b}_b4_pool`, `${b}_b4_proj`, `${b}_concat`,
  ]),
  'maxpool3', 'maxpool4',
]

const detailKeysByModel: Record<string, string[]> = {
  alexnet: ['conv1', 'pool1', 'conv2', 'pool2', 'conv3', 'conv4', 'conv5', 'pool5'],
  vgg16: [[1, 2], [2, 2], [3, 3], [4, 3], [5, 3]].flatMap(([b, count]) => [
    ...Array.from({ length: count }, (_, idx) => `conv${b}_${idx + 1}`),
    `pool${b}`,
  ]),
  googlenet: googlenetKeys,
  resnet18: [
    'stem_conv1', 'stem_maxpool',
    ...[1, 2, 3, 4].flatMap(s => [0, 1].flatMap(b => [
      `l${s}_b${b}_conv1`,
      `l${s}_b${b}_conv2`,
      ...(s > 1 && b === 0 ? [`l${s}_b${b}_downsample`] : []),
      `l${s}_b${b}_out`,
    ])),
  ],
  mobilenet_v3_large: [
    'stem',
    ...Array.from({ length: 15 }, (_, idx) => idx + 1).flatMap(i => (
      i === 1
        ? ['bneck1_dwconv', 'bneck1_project', 'bneck1_out']
        : [
            `bneck${i}_expand`,
            `bneck${i}_dwconv`,
            ...([4, 5, 6, 11, 12, 13, 14, 15].includes(i) ? [`bneck${i}_se`] : []),
            `bneck${i}_project`,
            `bneck${i}_out`,
          ]
    )),
    'last_conv',
  ],
  vit_b_16: [
    'conv_proj',
    ...Array.from({ length: 12 }, (_, idx) => idx + 1).flatMap(n => [
      `enc${n}_ln1`, `enc${n}_msa`, `enc${n}_ln2`, `enc${n}_mlp`, `enc${n}_out`,
    ]),
  ],
}

function buildResponse(algorithm: string, params: ClassificationParams): ClassificationResult {
  const model = models.find(m => m.id === algorithm)!
  const deep = model.paradigm === 'deep'
  const target = params.targetClassIndex === 0 ? fish : cat
  const detailKeys = detailKeysByModel[algorithm] ?? []
  return {
    algorithm,
    name: model.name,
    weights: model.weights,
    family: model.family,
    paradigm: model.paradigm,
    group: model.group,
    labelSpace: model.labelSpace,
    backend: deep ? 'mps' : 'cpu',
    deviceFallback: algorithm === 'resnet18' ? 'CUDA 设备不兼容，已回退至 MPS' : null,
    params,
    input: { width: 2, height: 2 },
    predictions: [cat, fish],
    timingMs: { decodeMs: 1, preprocessMs: 2, inferenceMs: 8, explainMs: 4, totalMs: 15 },
    preprocessing: deep ? { cropImageBase64: png, tensorShape: [1, 3, 224, 224], mean: [0.4], std: [0.2], rawStats: byChannel, normalizedStats: byChannel } : null,
    featureMaps: deep && params.includeFeatureMaps ? {
      stages: [1, 2, 3, 4, 5].map(n => ({
        id: 's' + n,
        label: '阶段 ' + n,
        layerName: 'layer' + n,
        shape: [1, 4, 2, 2],
        activationSummary: { ...stats, activeRatio: 0.5 },
        meanMapBase64: png,
        topChannelsBase64: png,
        topChannelIndices: [0, 1, 2, 3],
      })),
      detailNodes: Object.fromEntries(detailKeys.map(key => [key, makeDetailFeature(key)])),
      globalFeature: { layerName: 'avgpool', shape: [1, 512], l2Norm: 9.5, mean: 0.2, std: 0.4, activeRatio: 0.6 },
    } : null,
    gradCam: deep && params.includeGradCam ? {
      method: 'grad-cam',
      layerName: 'layer4',
      targetClassIndex: target.classIndex,
      targetLabel: target.label,
      targetLabelZh: target.labelZh,
      heatmapBase64: png,
      overlayBase64: png,
    } : null,
    traditionalArtifacts: deep ? null : {
      resizedImageBase64: png,
      ...(algorithm === 'hog_svm' ? { grayImageBase64: png } : {}),
      imageBase64: png,
      histograms: algorithm === 'lbp_color_tree' ? { LBP: [0.6, 0.4], 色相: [0.5, 0.5] } : { 特征分布: [0.2, 0.8] },
      keypointCount: algorithm === 'bow_svm' ? 12 : undefined,
      summary: algorithm === 'hog_svm' ? { mean: 0.12, l2Norm: 4.5 } : undefined,
      decisionScores: [{ classIndex: 0, label: 'tench', labelZh: '丁鲷', value: 1.5 }],
      decisionPath: algorithm === 'lbp_color_tree'
        ? [{ node: 0, feature: 'LBP 0', value: 0.2, threshold: 0.1, wentLeft: false }]
        : null,
    },
  }
}

test('全部 9 种分类算法均拆分为差异化微结构 DAG、唯一 predictions 主输出且参数闭合', () => {
  for (const [id, , group] of methods) {
    const plan = resolvePipelineSession(pipelineRegistry, id, 'python-backend').plan!
    expect(plan).toBeDefined()
    expect(plan.algorithm.pipeline.outputNodeIds).toEqual(['predictions'])
    const topK = plan.algorithm.parameters!.find(p => p.id === 'topK')!
    expect(acceptsParameter(topK, 10)).toBe(true)
    expect(acceptsParameter(topK, 11)).toBe(false)
    const forbiddenUniversal = ['register_forward_hook', 'activations[0]', 'branch3[', 'branch2[', 'branch4[', 'features[', 'block[', 'layer4[', '或 ViT', 'CNN 或 ViT']
    for (const step of plan.sequence) {
      const desc = step.node.presentationOverrides?.description ?? step.definition.presentation.description ?? ''
      const codes = (step.node.presentationOverrides?.codeTemplates ?? step.definition.presentation.codeTemplates ?? [])
        .map(c => c.source).join('\n')
      expect(desc.length).toBeGreaterThan(10)
      expect(codes.length).toBeGreaterThan(10)
      for (const forbidden of forbiddenUniversal) {
        expect(desc).not.toContain(forbidden)
        expect(codes).not.toContain(forbidden)
      }
      if (id !== 'vit_b_16') {
        expect(desc).not.toContain('encoder.ln')
        expect(codes).not.toContain('encoder.ln')
      }
    }
    if (group === 'traditional') {
      expect(plan.algorithm.parameters!.map(p => p.id)).toEqual(['topK'])
      expect(plan.sequence.some(step => (step.definition.presentation.description ?? '').includes('topK'))).toBe(true)
    } else {
      expect(plan.algorithm.parameters!.map(p => p.id)).toEqual(['topK', 'targetClassIndex'])
      const stages = plan.algorithm.pipeline.stages
      const expandedIds = stages.filter(s => !s.defaultCollapsed).map(s => s.id)
      if (id === 'googlenet') {
        expect(stages).toHaveLength(10)
        expect(expandedIds).toEqual(['stem', 'inception-3a', 'inception-5b'])
      } else if (id === 'alexnet') {
        expect(stages.map(s => s.id)).toEqual(['alexnet-shallow', 'alexnet-deep'])
        expect(expandedIds).toEqual(['alexnet-shallow', 'alexnet-deep'])
        expect(plan.algorithm.description).toContain('groups=2')
      } else if (id === 'vgg16') {
        expect(stages).toHaveLength(5)
        expect(expandedIds).toEqual(['vgg-block-1', 'vgg-block-5'])
      } else if (id === 'resnet18') {
        expect(stages).toHaveLength(9)
        expect(expandedIds).toEqual(['resnet-stem', 'resnet-l2-b0', 'resnet-l4-b1'])
      } else if (id === 'mobilenet_v3_large') {
        expect(stages).toHaveLength(15)
        expect(expandedIds).toEqual(['mb-bneck-5', 'mb-bneck-15'])
      } else if (id === 'vit_b_16') {
        expect(stages).toHaveLength(12)
        expect(expandedIds).toEqual(['vit-enc1', 'vit-enc12'])
      }
      const allDesc = plan.sequence
        .map(step => step.node.presentationOverrides?.description ?? step.definition.presentation.description ?? '')
        .join(' ')
      expect(allDesc).toContain('topK')
      expect(allDesc).toContain('targetClassIndex')
      const headStep = plan.sequence.find(step => step.node.id === 'classify-head')!
      const headDesc = headStep.node.presentationOverrides?.description ?? headStep.definition.presentation.description ?? ''
      expect(headDesc).toContain('候选类别数（topK）')
      expect(headDesc).toContain('Grad-CAM 与目标类别（targetClassIndex）')
      const headCode = (headStep.node.presentationOverrides?.codeTemplates ?? headStep.definition.presentation.codeTemplates ?? [])[0]!
      const headHtml = highlightCode(headCode.source, headCode.language)
      expect(headHtml).toContain('<span class="hljs-keyword">if</span>')
      expect(headHtml).toContain('<span class="hljs-comment">#')
      expect(headHtml).toContain('<span class="hljs-literal">True</span>')
    }
  }
  expect(resolvePipelineSession(pipelineRegistry, 'bow_svm', 'python-backend').plan!.sequence).toHaveLength(4)
  expect(resolvePipelineSession(pipelineRegistry, 'hog_svm', 'python-backend').plan!.sequence).toHaveLength(3)
  expect(resolvePipelineSession(pipelineRegistry, 'lbp_color_tree', 'python-backend').plan!.sequence).toHaveLength(5)
  // Differentiated micro-architectures
  const googlenet = resolvePipelineSession(pipelineRegistry, 'googlenet', 'python-backend').plan!
  expect(googlenet.sequence.map(op => op.node.id)).toEqual(
    expect.arrayContaining([
      'stem-conv1', 'inc-3a-b1', 'inc-3a-concat', 'maxpool3', 'inc-4a-concat', 'maxpool4',
      'inc-5b-b1', 'inc-5b-b2-red', 'inc-5b-b2-conv', 'inc-5b-b3-red', 'inc-5b-b3-conv', 'inc-5b-b4-pool', 'inc-5b-b4-proj', 'inc-5b-concat',
    ]),
  )
  const resnet = resolvePipelineSession(pipelineRegistry, 'resnet18', 'python-backend').plan!
  expect(resnet.sequence.map(op => op.node.id)).toEqual(expect.arrayContaining(['l2-b0-conv1', 'l2-b0-shortcut', 'l2-b0-add', 'l4-b1-shortcut', 'l4-b1-add']))
  const mobilenet = resolvePipelineSession(pipelineRegistry, 'mobilenet_v3_large', 'python-backend').plan!
  expect(mobilenet.sequence.map(op => op.node.id)).toEqual(expect.arrayContaining(['mb-stem', 'mb-b5-expand', 'mb-b5-dwconv', 'mb-b5-se', 'mb-b5-project', 'mb-b5-add', 'mb-last-conv']))
  const vit = resolvePipelineSession(pipelineRegistry, 'vit_b_16', 'python-backend').plan!
  expect(vit.sequence.map(op => op.node.id)).toEqual(expect.arrayContaining(['vit-patch-embed', 'vit-enc1-msa', 'vit-enc1-ln2', 'vit-enc12-mlp', 'vit-enc12-out']))
})

test('分类页复用统一工作台，支持差异化深度单步/折叠/堆叠 Grad-CAM 切换、开关跳过态与传统 DAG', async () => {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('FormData', NativeFormData)
  vi.stubGlobal('crypto', webcrypto)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const requests: { algorithm: string; params: ClassificationParams }[] = []

  vi.stubGlobal('fetch', vi.fn(async (raw: string, options?: RequestInit) => {
    if (raw === '/api/classify/models') return Response.json({ runtimeAvailable: true, availableDevices: ['cpu'], models })
    if (raw === '/api/classify/samples') {
      return Response.json([{
        filename: 'chelsea.png', description: '虎斑猫', url: '/samples/cat',
        referenceClass: { classIndex: 281, label: 'tabby' },
      }])
    }
    if (raw === '/api/classify') {
      const payload = options?.body as FormData
      const algorithm = String(payload.get('algorithm'))
      const params = JSON.parse(String(payload.get('params'))) as ClassificationParams
      requests.push({ algorithm, params })
      if (algorithm === 'vgg16') return Response.json({ detail: '请先下载 vgg16 权重' }, { status: 503 })
      return Response.json(buildResponse(algorithm, params))
    }
    return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } })
  }))

  const wrapper = mount(ClassificationPage, {
    attachTo: document.body,
    global: { plugins: [PrimeVue], stubs: { RouterLink: true, teleport: true } },
  })
  try {
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    for (const group of ['传统分类方法', '经典 CNN', '现代架构']) expect(wrapper.text()).toContain(group)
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

    expect(wrapper.get('h1').text()).toContain('视觉词袋')
    await treeItem('ResNet-18').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('ResNet-18'))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    expect(treeItem('ResNet-18').text()).not.toContain('就绪')
    expect(wrapper.text()).not.toContain('需换素材')
    expect(treeItem('VGG-16').text()).toContain('待准备')
    // ResNet-18 removes toggle switches and keeps Layer 2.0 projection & Layer 4.1 identity expanded alongside Stem
    expect(wrapper.findAllComponents(ToggleSwitch)).toHaveLength(0)
    expect(wrapper.find('[data-node="res-stem-conv1"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="l2-b0-shortcut"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="l2-b0-add"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="l4-b1-shortcut"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="l4-b1-add"]').exists()).toBe(true)

    // Stepping through deep DAG reuses session cache (only 1 POST /api/classify call)
    await runStep()
    await vi.waitFor(() => expect(wrapper.find('[data-node="preprocessing"]').classes()).toContain('state-ready'))
    await wrapper.get('[data-stage-collapse="resnet-stem"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-stage-expand="resnet-stem"]').exists()).toBe(true))
    await wrapper.get('[data-stage-expand="resnet-stem"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-node="res-stem-conv1"]').exists()).toBe(true))
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 3000 })

    expect(requests).toHaveLength(1)
    expect(requests[0].params.includeFeatureMaps).toBe(true)
    expect(requests[0].params.includeGradCam).toBe(true)
    expect(wrapper.get('.work-toolbar').text()).toContain('本地后端 · MPS')
    await wrapper.get('[data-node="predictions"]').trigger('click')
    expect(wrapper.findAll('.wb-detail-heading').map(el => el.text())).toEqual(['原理', '代码', '可视化'])
    expect(wrapper.text()).toContain('15.0 ms')
    expect(wrapper.text()).toContain('CUDA 设备不兼容，已回退至 MPS')
    expect(wrapper.text()).toContain('虎斑猫 · tabby')
    expect(wrapper.find('section[aria-label="Grad-CAM 归因"]').exists()).toBe(true)

    // Click candidate #2 inside stacked predictions to recompute Grad-CAM and compare against top-1 baseline
    const candidateBtn = wrapper.findAll('section[aria-label="Top-K 双语预测"] button')
      .find(button => button.text().includes('丁鲷'))!
    await candidateBtn.trigger('click')
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[1].params.targetClassIndex).toBe(0)
    await vi.waitFor(() => expect(wrapper.text()).toContain('首选类别 Grad-CAM 叠加图 · 虎斑猫'))

    // Verify AlexNet keeps single-stream topology with 2012 dual-GPU annotation and 0 toggles
    await treeItem('AlexNet').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('AlexNet'))
    expect(wrapper.findAllComponents(ToggleSwitch)).toHaveLength(0)
    await vi.waitFor(() => expect(wrapper.find('[data-node="alex-conv1"]').exists()).toBe(true))
    await wrapper.get('[data-node="alex-conv1"]').trigger('click')
    expect(wrapper.get('[aria-label="步骤讲解"]').text()).toContain('2012')
    expect(wrapper.get('[aria-label="步骤讲解"]').text()).toContain('groups=2')

    // Verify ViT-B/16 uses ViT-only CLS token global-pool without CNN/avgpool ambiguity
    await treeItem('ViT-B/16').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('ViT-B/16'))
    expect(wrapper.findAllComponents(ToggleSwitch)).toHaveLength(0)
    await vi.waitFor(() => expect(wrapper.find('[data-node="global-pool"]').exists()).toBe(true))
    await wrapper.get('[data-node="global-pool"]').trigger('click')
    expect(wrapper.get('[aria-label="步骤讲解"]').text()).toContain('encoder.ln')
    expect(wrapper.get('[aria-label="步骤讲解"]').text()).not.toContain('平均池化（CNN）')
    // 旧响应只有 detailNodes，不能用 LN2 的图代替第一次相加结果。
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 3000 })
    await wrapper.get('[data-node="vit-enc1-add1-feat"]').trigger('click')
    expect(wrapper.text()).toContain('此记录缺少归一化前的序列')
    expect(requests).toHaveLength(3)

    // Verify GoogLeNet keeps 3a & 5b expanded and allows expanding 4a
    await treeItem('GoogLeNet').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('GoogLeNet'))
    expect(wrapper.findAllComponents(ToggleSwitch)).toHaveLength(0)
    await vi.waitFor(() => expect(wrapper.find('[data-node="stage:inception-4a"]').exists()).toBe(true))
    expect(wrapper.find('[data-node="stem-conv1"]').exists()).toBe(true)
    await wrapper.get('[data-stage-expand="inception-4a"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-node="inc-4a-b1"]').exists()).toBe(true))
    await runAll()
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 3000 })

    // Missing weight surfaces 503 detail
    await treeItem('VGG-16').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('[role="alert"]').text()).toContain('请先下载 vgg16 权重'))

    // Verify hog_svm stacks histogram + summary stats in hog-map and decision scores inside predictions
    await treeItem('HOG + SVM').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('h1').text()).toBe('HOG + SVM'))
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 3000 })
    await wrapper.get('[data-node="hog-map"]').trigger('click')
    expect(wrapper.find('img[alt="HOG 方向能量图"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('L2 范数 4.500')

    // Switch to lbp_color_tree dual-branch parallel DAG with decision path stacked inside predictions
    await treeItem('LBP 与颜色 + 决策树').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('虎斑猫'))
    expect(wrapper.find('[data-stage-collapse="texture-color-features"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="extract-lbp"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="extract-hsv"]').exists()).toBe(true)
    await runAll()
    await vi.waitFor(() => expect(wrapper.get('.status-line').text()).toContain('处理完成'), { timeout: 3000 })
    await wrapper.get('[data-node="predictions"]').trigger('click')
    expect(wrapper.text()).toContain('分类范围 · Imagenette 10 类')
    expect(wrapper.text()).toContain('决策树路径')
    expect(wrapper.find('table[aria-label="Imagenette 10 类决策值"]').classes()).toContain('wb-table')
    expect(wrapper.find('img[aria-label="LBP 纹理伪彩图"]').exists() || wrapper.find('[data-node="lbp-map"]').classes().includes('state-ready')).toBe(true)

    expect(wrapper.findComponent(MediaPickerDialog).props('demoSamples')?.some(sample => sample.type === 'video')).toBe(true)
  } finally {
    wrapper.unmount()
  }
}, 15000)
