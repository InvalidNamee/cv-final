import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import SelectButton from 'primevue/selectbutton'
import { defineComponent, h } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, vi } from 'vitest'
import { artifactNode, artifactView } from '../../src/algorithms/shared/classicImage'
import { pipelineRegistrations, pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { projectPipeline } from '../../src/core/pipeline/projection'
import type { DataSchema } from '../../src/core/schema/data'
import GlobalControls from '../../src/workspace/sidebar/GlobalControls.vue'
import PipelineDataView from '../../src/workspace/inspector/PipelineDataView.vue'
import StepExplanation from '../../src/workspace/inspector/StepExplanation.vue'
import { highlightCode } from '../../src/workspace/inspector/codeHighlight'
import { provideArtifactSelection } from '../../src/renderers/shared/artifactSelection'

test('右侧展示所有操作参数，共享 Harris k 只出现一次并更新两处绑定', async () => {
  const plan = pipelineRegistry.resolve('harris', 'opencv-wasm')
  const parameters = createParameterStore(plan)
  const store = createDataStore()
  const wrapper = mount(GlobalControls, {
    props: {
      algorithm: plan.algorithm, projection: projectPipeline(plan), fields: parameters.fields,
      read: field => parameters.value(field.spec.id, field.operationId),
      fieldId: field => (field.operationId ?? 'global') + '-' + field.spec.id,
      registry: pipelineRegistry, store, refs: {}, revision: 0,
      onChange: (field, value) => parameters.set(field.spec.id, value, field.operationId),
    },
    global: { plugins: [PrimeVue] },
  })
  try {
    const labels = wrapper.findAll('label').map(label => label.text())
    expect(labels.filter(label => label === 'Harris 系数 k')).toHaveLength(1)
    expect(labels).toContain('质量阈值')
    expect(labels).toContain('最小间距')
    expect(labels).toContain('最多角点')
    expect(wrapper.text()).not.toContain('执行环境')
    expect(wrapper.text()).not.toContain('输出 · 角点标记图')
    expect(wrapper.find('.field-header').exists()).toBe(true)
    expect(wrapper.find('.formula').exists()).toBe(false)
    wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 0.1)
    await wrapper.setProps({ revision: 1 })
    const snapshot = parameters.snapshot()
    expect(snapshot.operationParameters['harris-response'].k).toBe(0.1)
    expect(snapshot.operationParameters['harris-select'].k).toBe(0.1)
    expect(wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(0.1)
  } finally { wrapper.unmount() }
})

test('底部步骤讲解读取当前参数生成代码和公式，不包含参数编辑控件', () => {
  const plan = pipelineRegistry.resolve('harris', 'opencv-wasm')
  const step = projectPipeline(plan).steps.find(step => step.operationId === 'harris-response')!
  const wrapper = mount(StepExplanation, { props: {
    step, values: { k: 0.1 }, registry: pipelineRegistry, store: createDataStore(), refs: {},
  } })
  try {
    expect(wrapper.text()).toContain('Harris 响应')
    expect(wrapper.get('pre.hljs-code code.hljs').text()).toContain('0.1')
    expect(wrapper.findAll('pre.hljs-code code.hljs span').length).toBeGreaterThan(0)
    expect(wrapper.find('.katex').exists()).toBe(true)
    expect(wrapper.find('input').exists()).toBe(false)
  } finally { wrapper.unmount() }
})

test('离线代码高亮支持 JavaScript/Python 词法标记并对未知语言安全转义', () => {
  const highlighted = highlightCode('const res = cv.Canny(src, dst, 50, 150) // edge', 'javascript')
  expect(highlighted).toContain('hljs-keyword')
  expect(highlighted).toContain('hljs-number')
  expect(highlighted).toContain('hljs-comment')
  for (const lang of ['python', 'py']) {
    const py = highlightCode('target = "tabby" if targetClassIndex < 0 else None # cam\nkeep = True\nval = 1024', lang)
    expect(py).toContain('hljs-keyword')
    expect(py).toContain('hljs-string')
    expect(py).toContain('hljs-literal')
    expect(py).toContain('hljs-number')
    expect(py).toContain('hljs-comment')
  }
  const escaped = highlightCode('<script>alert("x")</script> & 1 < 2', 'unknown-lang')
  expect(escaped).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; 1 &lt; 2')
})

test('GlobalControls 将 6 项边缘核离散选项直接外显为切换按钮组', async () => {
  const plan = pipelineRegistry.resolve('edge-derivative', 'opencv-wasm')
  const parameters = createParameterStore(plan)
  const store = createDataStore()
  const wrapper = mount(GlobalControls, {
    props: {
      algorithm: plan.algorithm, projection: projectPipeline(plan), fields: parameters.fields,
      read: field => parameters.value(field.spec.id, field.operationId),
      fieldId: field => (field.operationId ?? 'global') + '-' + field.spec.id,
      registry: pipelineRegistry, store, refs: {}, revision: 0,
      onChange: (field, value) => parameters.set(field.spec.id, value, field.operationId),
    },
    global: { plugins: [PrimeVue] },
  })
  try {
    const buttonGroup = wrapper.getComponent(SelectButton)
    expect((buttonGroup.props('options') as unknown[]).length).toBe(6)
    expect(wrapper.find('select').exists()).toBe(false)
  } finally { wrapper.unmount() }
})

test('大热力图只渲染 16×32 窗口，行列定位可以读取末端真实数值', async () => {
  const store = createDataStore()
  const owner = store.createOwner('heatmap-window')
  const schema: DataSchema = { type: 'descriptor', shape: ['N', 'M'], dtype: 'float32', layout: 'orb' }
  const rows = 40, cols = 80
  const values = Array.from({ length: rows * cols }, (_, index) => index - 12)
  const ref = store.put(owner, { schema, value: { rows, cols, channels: () => 1, data32F: values } })
  const node = artifactNode('descriptors', '描述子', schema, [artifactView('heatmap', { data: 'descriptors' })])
  const wrapper = mount(PipelineDataView, { props: { node, registry: pipelineRegistry, store, refs: { descriptors: ref } } })
  try {
    expect(wrapper.get('.wb-table-wrap table').classes()).toContain('wb-table')
    expect(wrapper.findAll('td')).toHaveLength(16 * 32)
    expect(wrapper.text()).toContain('40 行 × 80 列')
    expect(wrapper.findAll('td')[0].text()).toBe('-12')
    expect(wrapper.findAll('td')[0].attributes('style')).toContain('126, 79, 163')
    await wrapper.get('input[max="39"]').setValue(39)
    await wrapper.get('input[max="79"]').setValue(79)
    expect(wrapper.findAll('td')).toHaveLength(1)
    expect(wrapper.get('td').text()).toBe(String(values.at(-1)))
    expect(wrapper.get('td').attributes('title')).toContain('行 39，列 79')
  } finally { wrapper.unmount(); store.release(owner) }
})

test('显示方式使用单选 toggle，拒绝空选择且跨视图保留同一坐标', async () => {
  const store = createDataStore()
  const owner = store.createOwner('toggle')
  const schema: DataSchema = { type: 'image', dtype: 'uint8', shape: ['H', 'W'] }
  const ref = store.put(owner, { schema, value: { rows: 3, cols: 3, channels: () => 1, data: [1, 2, 3, 4, 5, 6, 7, 8, 9] } })
  const node = artifactNode('input', '输入', schema, [
    artifactView('pixel-grid', { data: 'input' }), artifactView('pixel-row', { data: 'input' }),
  ])
  const wrapper = mount(defineComponent({ setup() {
    const selection = provideArtifactSelection()
    selection.pixel = { x: 1, y: 2 }
    return () => h(PipelineDataView, { node, registry: pipelineRegistry, store, refs: { input: ref } })
  } }), { global: { plugins: [PrimeVue] } })
  try {
    expect(wrapper.find('select').exists()).toBe(false)
    expect(wrapper.getComponent(SelectButton).props('allowEmpty')).toBe(false)
    wrapper.getComponent(SelectButton).vm.$emit('update:modelValue', null)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('table[aria-label="局部像素栅格"]').exists()).toBe(true)
    await wrapper.findAll('button').find(button => button.text() === '行灰度曲线')!.trigger('click')
    expect(wrapper.find('svg[aria-label="行像素曲线"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('当前值 8')
    expect((wrapper.get('input[max="2"]').element as HTMLInputElement).value).toBe('1')
  } finally { wrapper.unmount(); store.release(owner) }
})

test('所有已注册流程不再暴露独立矩阵 renderer，核默认显示真实热力图', () => {
  expect(pipelineRegistry.renderers.has('matrix')).toBe(false)
  for (const { id } of pipelineRegistrations.algorithms) {
    const plan = pipelineRegistry.resolve(id, pipelineRegistry.algorithm(id)?.executorId ?? 'opencv-wasm')
    for (const node of plan.data.values()) {
      expect(node.renderers.some(view => view.rendererId === 'matrix')).toBe(false)
      if (node.schema.type === 'kernel') {
        expect(node.defaultRenderer).toBe('heatmap')
        expect(node.renderers).toHaveLength(1)
      }
    }
  }
})

test('步骤详情公式与代码块限制在容器宽度内并在内部横向滚动', () => {
  const stepCss = readFileSync(resolve(process.cwd(), 'src/workspace/inspector/StepExplanation.vue'), 'utf8')
  const detailCss = readFileSync(resolve(process.cwd(), 'src/workspace/inspector/StepDetailPanel.vue'), 'utf8')
  expect(stepCss).toContain('grid-template-columns: minmax(0, 1fr)')
  expect(stepCss).toContain('margin: 0')
  expect(stepCss).toContain('overflow-x: auto')
  expect(detailCss).toContain('grid-template-columns: minmax(0, 1fr)')
})

test('状态行以状态标签和素材名标签显示，不用「 · 」拼接也不回显参数值', async () => {
  const { default: PipelineWorkspace } = await import('../../src/workspace/PipelineWorkspace.vue')
  const { default: MediaInput } = await import('../../src/samples/ui/MediaInput.vue')
  const { canny } = await import('../../src/algorithms/basic/canny')
  const { testCannyRegistry } = await import('../fixtures/canny')
  const { OPENCV_ENVIRONMENT } = await import('../../src/executors/opencv/spec')
  const { flushPromises } = await import('@vue/test-utils')

  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const wrapper = mount(PipelineWorkspace, {
    props: {
      registry: testCannyRegistry(canny),
      algorithmId: canny.id,
      executorId: OPENCV_ENVIRONMENT.id,
    },
    global: { plugins: [PrimeVue], stubs: { Dialog: { props: ['visible'], template: '<div v-if="visible"><slot /></div>' } } },
  })
  try {
    await flushPromises()
    await wrapper.findAll('button').find(b => b.text() === '选择素材')!.trigger('click')
    wrapper.getComponent(MediaInput).vm.$emit('select', { blob: new Blob(['a']), label: '状态测试图', metadata: { source: 'upload', width: 16, height: 16 } })
    await flushPromises()
    await wrapper.findAll('button').find(b => b.text() === '运行全部')!.trigger('click')
    await flushPromises()
    const alert = wrapper.find('[role="alert"]')
    expect(alert.exists(), alert.exists() ? alert.text() : '').toBe(false)
    await vi.waitFor(() => expect(wrapper.get('.status-line .status-tag').text()).toBe('处理完成'))
    const statusLine = wrapper.get('.status-line')
    expect(statusLine.get('.sample-tag').text()).toBe('状态测试图')
    expect(statusLine.text()).not.toContain(' · ')
    expect(statusLine.text()).not.toContain('低阈值')
  } finally {
    wrapper.unmount()
    createUrl.mockRestore()
    revokeUrl.mockRestore()
  }
})


test('特征页面的未实现说明只列出仍缺少的方法', async () => {
  const { default: FeaturePage } = await import('../../src/pages/FeaturePage.vue')
  const wrapper = mount(FeaturePage, { global: { stubs: { PipelineWorkspace: true, RouterLink: true } } })
  const note = wrapper.get('.module-note').text()
  expect(note).toContain('本期未接入 denseSIFT、SURF、Haar-like 和 Fisher Vector')
  expect(note).not.toMatch(/LBP|HOG|[、\s]SIFT/)
  wrapper.unmount()
})

test('步骤详情面板按「原理」「代码」「可视化」三栏组织且预处理表采用统一主题样式', async () => {
  const { default: StepDetailPanel } = await import('../../src/workspace/inspector/StepDetailPanel.vue')
  const { default: PreprocessingStatsRenderer } = await import('../../src/renderers/classification/PreprocessingStatsRenderer.vue')
  const plan = pipelineRegistry.resolve('harris', 'opencv-wasm')
  const projection = projectPipeline(plan)
  const step = projection.steps.find(item => item.operationId === 'harris-response')!
  const detail = mount(StepDetailPanel, {
    props: {
      projection,
      selectedStep: step,
      detailNodes: [{ port: '输出 · 响应图', data: plan.data.get('response')! }],
      values: { k: 0.04 },
      registry: pipelineRegistry,
      store: createDataStore(),
      refs: {},
    },
    global: { plugins: [PrimeVue] },
  })
  try {
    const headings = detail.findAll('.wb-detail-heading').map(el => el.text())
    expect(headings).toEqual(['原理', '代码', '可视化'])
  } finally {
    detail.unmount()
  }

  const store = createDataStore()
  const owner = store.createOwner('preproc')
  const stat = { min: 0, max: 1, mean: 0.5, std: 0.2 }
  const ref = store.put(owner, {
    schema: { type: 'classification-preprocess' },
    value: {
      cropImageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAIAAAUAAYoz4bQAAAAASUVORK5CYII=',
      tensorShape: [1, 3, 224, 224],
      mean: [0.485, 0.456, 0.406],
      std: [0.229, 0.224, 0.225],
      rawStats: { R: stat, G: stat, B: stat },
      normalizedStats: { R: stat, G: stat, B: stat },
    },
  })
  const node = artifactNode('preprocessing', '预处理', { type: 'classification-preprocess' }, [
    artifactView('classification-preprocessing', { data: 'preprocessing' }),
  ])
  const preproc = mount(PreprocessingStatsRenderer, {
    props: { label: '预处理', config: node.renderers[0], bindings: { data: ref }, store },
  })
  try {
    expect(preproc.get('.wb-table-wrap table').classes()).toContain('wb-table')
    expect(preproc.find('figure.wb-figure').exists()).toBe(true)
  } finally {
    preproc.unmount()
    store.release(owner)
  }
})

test('GlobalControls 为 GoogLeNet 渲染候选类别数与 Grad-CAM 目标类别说明文字', () => {
  const plan = pipelineRegistry.resolve('googlenet', 'python-backend')
  const parameters = createParameterStore(plan)
  const store = createDataStore()
  const wrapper = mount(GlobalControls, {
    props: {
      algorithm: plan.algorithm, projection: projectPipeline(plan), fields: parameters.fields,
      read: field => parameters.value(field.spec.id, field.operationId),
      fieldId: field => (field.operationId ?? 'global') + '-' + field.spec.id,
      registry: pipelineRegistry, store, refs: {}, revision: 0,
      onChange: (field, value) => parameters.set(field.spec.id, value, field.operationId),
    },
    global: { plugins: [PrimeVue] },
  })
  try {
    const descriptions = wrapper.findAll('.field-desc').map(node => node.text())
    expect(descriptions).toHaveLength(2)
    expect(descriptions[0]).toContain('前 K 个最可能的候选类别')
    expect(descriptions[1]).toContain('Grad-CAM')
    expect(descriptions[1]).toContain('−1')
  } finally {
    wrapper.unmount()
  }
})

test('GlobalControls 为 SIFT 与图像拼接渲染全部右侧参数行内说明文字', () => {
  const store = createDataStore()
  for (const [id, expectedCount] of [['sift', 5], ['feature-stitch', 5]] as const) {
    const plan = pipelineRegistry.resolve(id, 'python-backend')
    const parameters = createParameterStore(plan)
    const wrapper = mount(GlobalControls, {
      props: {
        algorithm: plan.algorithm, projection: projectPipeline(plan), fields: parameters.fields,
        read: field => parameters.value(field.spec.id, field.operationId),
        fieldId: field => (field.operationId ?? 'global') + '-' + field.spec.id,
        registry: pipelineRegistry, store, refs: {}, revision: 0,
        onChange: (field, value) => parameters.set(field.spec.id, value, field.operationId),
      },
      global: { plugins: [PrimeVue] },
    })
    try {
      expect(wrapper.findAll('.field-desc')).toHaveLength(expectedCount)
    } finally {
      wrapper.unmount()
    }
  }
})
