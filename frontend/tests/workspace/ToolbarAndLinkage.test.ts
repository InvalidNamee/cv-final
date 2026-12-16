import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, vi } from 'vitest'
import { canny } from '../../src/algorithms/basic/canny'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import MediaInput from '../../src/samples/ui/MediaInput.vue'
import PipelineWorkspace from '../../src/workspace/PipelineWorkspace.vue'
import WorkspaceToolbar from '../../src/workspace/toolbar/WorkspaceToolbar.vue'
import { testCannyRegistry } from '../fixtures/canny'

test('WorkspaceToolbar renders lucide icons on run/step/reset buttons and shows next step label in title', () => {
  const wrapper = mount(WorkspaceToolbar, {
    props: {
      running: false,
      ready: true,
      hasNextStep: true,
      nextStepLabel: '灰度化',
      hasParameters: true,
      hasDatabase: false,
      narrow: false,
      executorLabel: '浏览器 CPU',
    },
    global: { plugins: [PrimeVue] },
  })
  try {
    for (const label of ['运行全部', '单步运行', '重置参数']) {
      const btn = wrapper.findAll('button').find(b => b.text() === label)
      expect(btn, label).toBeTruthy()
      expect(btn!.find('svg').exists(), label + ' svg').toBe(true)
    }
    const stepBtn = wrapper.findAll('button').find(b => b.text() === '单步运行')!
    expect(stepBtn.attributes('title')).toContain('灰度化')
  } finally {
    wrapper.unmount()
  }
})

test('selecting an operation highlights its parameter group and scrolls it into view; parameterless ops do not scroll', async () => {
  const scrollSpy = vi.fn()
  const originalScrollIntoView = Element.prototype.scrollIntoView
  Element.prototype.scrollIntoView = scrollSpy

  const wrapper = mount(PipelineWorkspace, {
    props: {
      registry: pipelineRegistry,
      categoryId: 'feature-extraction',
      algorithmId: 'harris',
      executorId: OPENCV_ENVIRONMENT.id,
    },
    global: { plugins: [PrimeVue] },
  })
  try {
    await nextTick()
    scrollSpy.mockClear()

    // Select a parameterless operation ("灰度化" -> to-gray)
    await vi.waitFor(() => expect(wrapper.find('.pipeline button[data-node="to-gray"]').exists()).toBe(true))
    await wrapper.get('.pipeline button[data-node="to-gray"]').trigger('click')
    await nextTick()
    const scrolledParamsAfterGray = scrollSpy.mock.instances.filter(el => (el as HTMLElement).tagName === 'SECTION' && (el as HTMLElement).hasAttribute?.('data-operation'))
    expect(scrolledParamsAfterGray).toHaveLength(0)

    scrollSpy.mockClear()
    // Select "选择角点" (harris-select) which has a parameter group on the right
    await wrapper.get('.pipeline button[data-node="harris-select"]').trigger('click')
    await nextTick()
    const group = wrapper.get('.global-controls section[data-operation="harris-select"]')
    expect(group.classes()).toContain('is-active')
    const scrolledParams = scrollSpy.mock.instances.filter(el => (el as HTMLElement).tagName === 'SECTION' && (el as HTMLElement).getAttribute?.('data-operation') === 'harris-select')
    expect(scrolledParams).toHaveLength(1)
  } finally {
    wrapper.unmount()
    Element.prototype.scrollIntoView = originalScrollIntoView
  }
})

test('stepping forward scrolls the newly selected node in PipelineGraph and running pulse obeys reduced motion', async () => {
  const scrollSpy = vi.fn()
  const originalScrollIntoView = Element.prototype.scrollIntoView
  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  Element.prototype.scrollIntoView = scrollSpy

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
      label: '步进图',
      metadata: { source: 'upload', width: 16, height: 16 },
    })
    await flushPromises()
    scrollSpy.mockClear()

    const stepBtn = wrapper.findAll('button').find(b => b.text() === '单步运行')!
    expect(stepBtn.attributes('title')).toContain('灰度化')
    await stepBtn.trigger('click')
    await flushPromises()
    await nextTick()

    await vi.waitFor(() => {
      const scrolledNodes = scrollSpy.mock.instances.filter(el => (el as HTMLElement).getAttribute?.('data-node') === 'to-gray')
      expect(scrolledNodes.length).toBeGreaterThanOrEqual(1)
    })

    const graphSfc = readFileSync(resolve(process.cwd(), 'src/workspace/pipeline/PipelineGraph.vue'), 'utf8')
    expect(graphSfc).toContain('@keyframes op-pulse')
    expect(graphSfc).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.op-badge[\s\S]*animation: none/)
  } finally {
    wrapper.unmount()
    Element.prototype.scrollIntoView = originalScrollIntoView
    createUrl.mockRestore()
    revokeUrl.mockRestore()
  }
})
