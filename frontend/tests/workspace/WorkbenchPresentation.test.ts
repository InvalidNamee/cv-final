import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import SelectButton from 'primevue/selectbutton'
import { defineComponent, h } from 'vue'
import { expect, test } from 'vitest'
import { artifactNode, artifactView } from '../../src/algorithms/classicImage'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { createParameterStore } from '../../src/core/pipeline/parameters'
import { projectPipeline } from '../../src/core/pipeline/projection'
import type { DataSchema } from '../../src/core/schema/data'
import GlobalControls from '../../src/workspace/GlobalControls.vue'
import PipelineDataView from '../../src/workspace/PipelineDataView.vue'
import StepExplanation from '../../src/workspace/StepExplanation.vue'
import { provideArtifactSelection } from '../../src/workspace/artifactSelection'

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
    expect(wrapper.text()).toContain('输出 · 角点标记图')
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
    expect(wrapper.get('pre').text()).toContain('0.1')
    expect(wrapper.find('.katex').exists()).toBe(true)
    expect(wrapper.find('input').exists()).toBe(false)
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
  for (const category of pipelineRegistry.categories.values()) {
    for (const id of category.algorithmIds) {
      const plan = pipelineRegistry.resolve(id, 'opencv-wasm')
      for (const node of plan.data.values()) {
        expect(node.renderers.some(view => view.rendererId === 'matrix')).toBe(false)
        if (node.schema.type === 'kernel') {
          expect(node.defaultRenderer).toBe('heatmap')
          expect(node.renderers).toHaveLength(1)
        }
      }
    }
  }
})
