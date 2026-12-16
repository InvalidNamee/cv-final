import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { computed, nextTick } from 'vue'
import { expect, test, vi } from 'vitest'
import { canny } from '../../src/algorithms/basic/canny'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import MediaInput from '../../src/samples/ui/MediaInput.vue'
import StepDetailPanel from '../../src/workspace/inspector/StepDetailPanel.vue'
import GlobalControls from '../../src/workspace/sidebar/GlobalControls.vue'
import PipelineWorkspace from '../../src/workspace/PipelineWorkspace.vue'
import { testCannyRegistry } from '../fixtures/canny'

test('StepDetailPanel 选中折叠模块时显示模块摘要与子步骤列表，点击子步骤触发展开跳转', async () => {
  const store = createDataStore()
  const plan = pipelineRegistry.resolve('canny', OPENCV_ENVIRONMENT.id)
  const projection = projectPipeline(plan)
  const stage = projection.stages.find(s => s.id === 'canny')!

  const wrapper = mount(StepDetailPanel, {
    props: {
      projection,
      selectedStage: stage,
      states: { 'thin-edges': { status: 'succeeded' } },
      cursor: 'classify-edges',
      detailNodes: [{ port: '代表产物 · 细化图', data: plan.data.get('thinned')! }],
      values: {},
      registry: pipelineRegistry,
      store,
      refs: {},
    },
    global: { plugins: [PrimeVue] },
  })

  try {
    const summary = wrapper.get('[data-stage-summary="canny"]')
    expect(summary.text()).toContain('边缘检测')
    expect(summary.text()).toContain('模块 · 3 步')
    expect(summary.get('[data-stage-step="thin-edges"]').text()).toContain('已完成')
    expect(summary.get('[data-stage-step="classify-edges"]').text()).toContain('下一步')

    await summary.get('[data-stage-step="classify-edges"]').trigger('click')
    expect(wrapper.emitted('select-stage-step')).toEqual([['canny', 'classify-edges']])

    await summary.get('[data-expand-from-detail]').trigger('click')
    expect(wrapper.emitted('expand-stage')).toEqual([['canny']])
  } finally {
    wrapper.unmount()
  }
})

test('GlobalControls 选中折叠模块时同时高亮所有关联参数组且不隐藏其余参数', () => {
  const store = createDataStore()
  const plan = pipelineRegistry.resolve('gabor-bank', OPENCV_ENVIRONMENT.id)
  const projection = projectPipeline(plan)
  const paramStore = createParameterStore(plan)
  const stage = projection.stages[1]

  const wrapper = mount(GlobalControls, {
    props: {
      algorithm: plan.algorithm,
      projection,
      fields: paramStore.fields,
      read: field => paramStore.value(field.spec.id, field.operationId),
      fieldId: field => (field.operationId ?? 'global') + '-' + field.spec.id,
      registry: pipelineRegistry,
      store,
      refs: {},
      selectedOperationIds: stage.operationNodeIds,
    },
    global: { plugins: [PrimeVue] },
  })

  try {
    const kernelGroups = [0, 1, 2, 3].map(i => wrapper.get(`.parameter-group[data-operation="gabor-kernel-${i}"]`))
    expect(kernelGroups.map(group => group.classes().includes('is-active'))).toEqual([false, true, false, false])
    // 非选中的全局与下游参数组仍然完整保留，不隐藏任何参数
    expect(wrapper.findAll('.parameter-group').length).toBeGreaterThanOrEqual(4)
  } finally {
    wrapper.unmount()
  }
})

test('折叠模块内单步运行时保持折叠并递增 m/n 进度，点击详情子步骤后展开并定位该步', async () => {
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  const wrapper = mount(PipelineWorkspace, {
    props: {
      registry: testCannyRegistry(canny),
      algorithmId: canny.id,
      executorId: OPENCV_ENVIRONMENT.id,
    },
    global: {
      plugins: [PrimeVue],
      stubs: { Dialog: { props: ['visible'], template: '<div v-if="visible"><slot /></div>' } },
    },
  })

  try {
    await flushPromises()
    await wrapper.findAll('button').find(b => b.text() === '选择素材')!.trigger('click')
    wrapper.getComponent(MediaInput).vm.$emit('select', {
      blob: new Blob(['x']),
      label: '测试图',
      metadata: { source: 'upload', width: 16, height: 16 },
    })
    await flushPromises()

    // 收起 preprocess（2 步：to-gray, smooth-image）
    await vi.waitFor(() => expect(wrapper.find('[data-stage-collapse="preprocess"]').exists()).toBe(true))
    await wrapper.get('[data-stage-collapse="preprocess"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-stage-id="preprocess"]').exists()).toBe(true))

    // 单步运行第一步 to-gray：应保持 preprocess 折叠，进度更新为 1/2，详情显示模块摘要
    const stepBtn = wrapper.findAll('button').find(b => b.text() === '单步运行')!
    await stepBtn.trigger('click')
    await flushPromises()
    await nextTick()

    const collapsedCard = wrapper.get('[data-stage-id="preprocess"]')
    expect(collapsedCard.text()).toContain('1/2')
    expect(wrapper.find('[data-stage-summary="preprocess"]').exists()).toBe(true)
    expect(wrapper.find('[data-node="to-gray"]').exists()).toBe(false)

    // 在模块摘要中点击第 2 步 smooth-image：展开模块并定位到 smooth-image
    await wrapper.get('[data-stage-summary="preprocess"] [data-stage-step="smooth-image"]').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[data-stage-id="preprocess"]').exists()).toBe(false))
    expect(wrapper.find('[data-stage-box="preprocess"]').exists()).toBe(true)
    await vi.waitFor(() => expect(wrapper.get('[data-node="smooth-image"]').attributes('aria-pressed')).toBe('true'))
  } finally {
    wrapper.unmount()
    createUrl.mockRestore()
    revokeUrl.mockRestore()
  }
})
