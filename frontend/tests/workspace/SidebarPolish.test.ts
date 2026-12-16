import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { nextTick, ref } from 'vue'
import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import type { RunInput } from '../../src/core/execution/contracts'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import { useWorkspaceStore } from '../../src/stores/workspace-store'
import PipelineWorkspace from '../../src/workspace/PipelineWorkspace.vue'
import AlgorithmSidebar from '../../src/workspace/sidebar/AlgorithmSidebar.vue'

function mountWithPrime(component: any, props: Record<string, unknown>) {
  return mount(component, {
    props,
    global: { plugins: [PrimeVue] },
  })
}

test('switching algorithm preserves AlgorithmSidebar DOM node, group expand state, and right inspector collapsed state', async () => {
  const wrapper = mountWithPrime(PipelineWorkspace, {
    registry: pipelineRegistry,
    categoryId: 'feature-extraction',
    algorithmId: 'harris',
    executorId: OPENCV_ENVIRONMENT.id,
  })
  await nextTick()

  const sidebarBefore = wrapper.get('aside[aria-label="算法栏"]').element
  const toolbarBefore = wrapper.get('div[aria-label="实验工具条"]').element
  expect(wrapper.get('aside[aria-label="算法栏"] .sidebar-title').text()).toBe('算法')
  expect(wrapper.get('aside[aria-label="全局控件"] .sidebar-title').text()).toBe('全局控件')

  // Collapse the right inspector sidebar
  await wrapper.get('button[aria-label="收起全局控件"]').trigger('click')
  expect(wrapper.find('button[aria-label="展开全局控件"]').exists()).toBe(true)

  // Collapse a group in the left sidebar
  const firstToggle = wrapper.get('aside[aria-label="算法栏"] .p-tree-node-toggle-button')
  await firstToggle.trigger('click')

  // Click another algorithm ("Gabor 滤波器组" under the still-expanded second group)
  const gaborLabel = wrapper.findAll('aside[aria-label="算法栏"] .p-tree-node-content')
    .find(node => node.text().includes('Gabor 滤波器组'))
  expect(gaborLabel).toBeTruthy()
  await gaborLabel!.trigger('click')
  await nextTick()

  const sidebarAfter = wrapper.get('aside[aria-label="算法栏"]').element
  const toolbarAfter = wrapper.get('div[aria-label="实验工具条"]').element
  expect(sidebarAfter).toBe(sidebarBefore)
  expect(toolbarAfter).toBe(toolbarBefore)
  expect(wrapper.get('h1.page-title').text()).toBe('Gabor 滤波器组')
  // Right inspector stayed collapsed across algorithm switch
  expect(wrapper.find('button[aria-label="展开全局控件"]').exists()).toBe(true)

  wrapper.unmount()
})

test('toolbar run buttons do not flash disabled while switching algorithms with an active sample', async () => {
  const originalFetch = globalThis.fetch
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })
  globalThis.fetch = (async () => ({ ok: true, blob: async () => blob }) as Response) as unknown as typeof fetch

  const wrapper = mountWithPrime(PipelineWorkspace, {
    registry: pipelineRegistry,
    categoryId: 'feature-extraction',
    algorithmId: 'harris',
    executorId: OPENCV_ENVIRONMENT.id,
  })
  try {
    const runBtn = () => wrapper.findAll('div[aria-label="实验工具条"] button').find(b => b.text() === '运行全部')!
    await new Promise(resolve => setTimeout(resolve, 20))
    await nextTick()
    expect(runBtn().attributes('disabled')).toBeUndefined()

    const orbNode = wrapper.findAll('aside[aria-label="算法栏"] .p-tree-node-content')
      .find(node => node.text().includes('ORB 特征'))!
    await orbNode.trigger('click')
    await nextTick()
    // Immediately after switching (before async restoreMedia resolves), button must NOT flash disabled
    expect(runBtn().attributes('disabled')).toBeUndefined()
  } finally {
    wrapper.unmount()
    globalThis.fetch = originalFetch
  }
})

test('sidebars render 18px lucide toggle icons and hide algorithm title when collapsed', async () => {
  const wrapper = mountWithPrime(PipelineWorkspace, {
    registry: pipelineRegistry,
    categoryId: 'feature-extraction',
    algorithmId: 'harris',
    executorId: OPENCV_ENVIRONMENT.id,
  })
  await nextTick()

  const leftIcon = wrapper.get('button[aria-label="收起算法栏"] svg[data-sidebar-icon="left"]')
  expect(leftIcon.attributes('width')).toBe('18')
  expect(leftIcon.attributes('height')).toBe('18')

  const rightIcon = wrapper.get('button[aria-label="收起全局控件"] svg[data-sidebar-icon="right"]')
  expect(rightIcon.attributes('width')).toBe('18')
  expect(rightIcon.attributes('height')).toBe('18')

  await wrapper.get('button[aria-label="收起算法栏"]').trigger('click')
  expect(wrapper.find('aside[aria-label="算法栏"] .sidebar-title').exists()).toBe(false)
  expect(wrapper.get('button[aria-label="展开算法栏"] svg[data-sidebar-icon="left"]').attributes('width')).toBe('18')

  expect(wrapper.get('aside[aria-label="全局控件"] .sidebar-title').text()).toBe('全局控件')
  await wrapper.get('button[aria-label="收起全局控件"]').trigger('click')
  expect(wrapper.find('aside[aria-label="全局控件"] .sidebar-title').exists()).toBe(false)
  expect(wrapper.get('button[aria-label="展开全局控件"] svg[data-sidebar-icon="right"]').attributes('width')).toBe('18')

  wrapper.unmount()
})

test('incompatible algorithm keeps pure label with separate muted tag and uses lucide chevron with hover styles', () => {
  const badSource = ref<RunInput>({
    owner: 'test',
    sample: {
      id: 'oversized',
      name: '超大图',
      resources: [{ id: 'image', role: 'image', type: 'image', dataRef: { id: 'r1', storage: 'memory', locator: 'mem:r1' }, metadata: { width: 99999, height: 100, bytes: 100 } }],
      relations: [],
      tags: [],
      metadata: {},
    },
  })
  const ui = useWorkspaceStore({
    registry: pipelineRegistry,
    categoryId: 'feature-extraction',
    algorithmId: 'harris',
    source: badSource,
  })

  const firstLeaf = ui.tree.value[0].children![0]
  expect(firstLeaf.label).toBe('Harris 角点检测')
  expect(firstLeaf.data.compatible).toBe(false)

  const wrapper = mountWithPrime(AlgorithmSidebar, {
    open: true,
    tree: ui.tree.value,
    expandedKeys: ui.expandedGroups.value,
    selectionKeys: ui.selectedAlgorithm.value,
  })

  expect(wrapper.findAll('svg[data-tree-chevron]').length).toBeGreaterThan(0)
  expect(wrapper.text()).not.toContain('需换素材')
  expect(wrapper.findAll('.compat-tag')).toHaveLength(0)

  const css = readFileSync(resolve(process.cwd(), 'src/workspace/sidebar/AlgorithmTree.vue'), 'utf8')
  expect(css).toContain('.p-tree-node-content.p-tree-node-selected::before')
  expect(css).toContain('.p-tree-node-content:hover')
  expect(css).toContain('.p-tree-node:not(.p-tree-node-leaf) > .p-tree-node-content:hover')

  wrapper.unmount()
})
