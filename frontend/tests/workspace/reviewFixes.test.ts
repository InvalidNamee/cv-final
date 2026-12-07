import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { expect, test, vi } from 'vitest'
import { basicExperiments } from '../../src/algorithms/basicExperiments'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { renderImagePreview } from '../../src/executors/opencv/operations'
import { gray } from '../../src/operations/opencv/schemas'
import { componentSchema } from '../../src/operations/opencv/teaching'
import { featureExperiments } from '../../src/algorithms/featureExperiments'
import { bowAssignmentsSchema } from '../../src/operations/opencv/features'
import PipelineDataView from '../../src/workspace/inspector/PipelineDataView.vue'
import { provideArtifactSelection } from '../../src/renderers/shared/artifactSelection'

vi.mock('../../src/executors/opencv/operations', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/executors/opencv/operations')>(),
  renderImagePreview: vi.fn(async () => ({ blob: new Blob(['label-preview']), schema: { type: 'encoded-image' } })),
}))

test('连通域真实标签节点请求预览并显示图像，切换数值视图保持同一产物', async () => {
  const store = createDataStore({ createObjectURL: () => 'blob:labels', revokeObjectURL: vi.fn() })
  const owner = store.createOwner('labels')
  const values = [0, 1, 1, 0]
  const ref = store.put(owner, {
    schema: componentSchema, value: { rows: 2, cols: 2, channels: () => 1, data32S: values },
  })
  const node = basicExperiments.find(a => a.id === 'connected-components')!.pipeline.dataNodes.find(n => n.id === 'labels')!
  const wrapper = mount(PipelineDataView, { props: { node, registry: pipelineRegistry, store, refs: { labels: ref } } })
  try {
    await flushPromises()
    expect(renderImagePreview).toHaveBeenCalled()
    expect(wrapper.get('img').attributes('src')).toBe('blob:labels')
    await wrapper.findAll('button').find(button => button.text() === '局部像素栅格')!.trigger('click')
    expect(wrapper.text()).toContain('当前值 0')
  } finally { wrapper.unmount(); store.release(owner) }
})

test.each([3, 5, 7])('中值证据按产物保存的 %i 邻域显示，忽略当前不同参数', async kernel => {
  const store = createDataStore()
  const owner = store.createOwner('median-history')
  const pixels = Array(49).fill(0)
  for (let y = 2; y <= 4; y++) for (let x = 2; x <= 4; x++) pixels[y * 7 + x] = 255
  const median = kernel === 3 ? 255 : 0
  const input = store.put(owner, { schema: gray, value: { rows: 7, cols: 7, channels: () => 1, data: pixels } })
  const output = store.put(owner, {
    schema: gray, value: { rows: 7, cols: 7, channels: () => 1, data: Array(49).fill(median) },
    metadata: { parameters: { kernel } },
  })
  const algorithm = basicExperiments.find(a => a.id === 'median-filter')!
  const filtered = algorithm.pipeline.dataNodes.find(n => n.id === 'filtered')!
  const node = { ...filtered, defaultRenderer: 'median' }
  const wrapper = mount(defineComponent({
    setup() {
      const selection = provideArtifactSelection()
      selection.pixel = { x: 3, y: 3 }
      return () => h(PipelineDataView, {
        node, registry: pipelineRegistry, store, refs: { gray: input, filtered: output }, parameterValues: { kernel: 3 },
      })
    },
  }))
  try {
    expect(wrapper.text()).toContain(`${kernel}×${kernel} 中值 ${median}`)
    expect(wrapper.text()).toContain(`实际输出 ${median}`)
    expect(wrapper.findAll('table td')).toHaveLength(kernel * kernel)
  } finally { wrapper.unmount(); store.release(owner) }
})

test('视觉词分配表展示逐描述子词编号以及有效空结果', async () => {
  const store = createDataStore()
  const owner = store.createOwner('assignments')
  const node = featureExperiments.find(a => a.id === 'bow')!.pipeline.dataNodes.find(n => n.id === 'assignments')!
  const ref = store.put(owner, {
    schema: bowAssignmentsSchema, value: { rows: 3, cols: 1, channels: () => 1, data32S: [0, 1, 0] },
  })
  const empty = store.put(owner, {
    schema: bowAssignmentsSchema, value: { rows: 0, cols: 1, channels: () => 1, data32S: [] },
  })
  const wrapper = mount(PipelineDataView, { props: { node, registry: pipelineRegistry, store, refs: { assignments: ref } } })
  try {
    expect(wrapper.findAll('td').map(cell => cell.text())).toEqual(['0', '1', '0'])
    await wrapper.setProps({ refs: { assignments: empty } })
    expect(wrapper.text()).toContain('有效空结果（0 行）')
    expect(wrapper.findAll('td')).toHaveLength(0)
  } finally { wrapper.unmount(); store.release(owner) }
})
