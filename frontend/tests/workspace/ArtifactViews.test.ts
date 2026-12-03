import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { artifactNode, artifactView } from '../../src/algorithms/classicImage'
import { gray, rgba } from '../../src/operations/opencv/definitions'
import { countSchema, frequencySchema, kernelSchema, lookupSchema, responseSchema, scaledSchema } from '../../src/operations/opencv/teaching'
import PipelineDataView from '../../src/workspace/PipelineDataView.vue'
import { provideArtifactSelection } from '../../src/workspace/artifactSelection'

function setup() {
  const store = createDataStore()
  const owner = store.createOwner('views')
  const refs = Object.create(null)
  function put(id: string, schema: typeof gray | typeof rgba | typeof countSchema | typeof frequencySchema
    | typeof lookupSchema | typeof kernelSchema | typeof responseSchema | typeof scaledSchema,
  rows: number, cols: number, values: number[]) {
    refs[id] = store.put(owner, {
      schema, value: { rows, cols, channels: () => 1, data: values, data64F: values, data32F: values },
    })
  }
  return { store, owner, refs, put }
}

test('直方图、累计曲线、量化表和匹配图联动同一输入级，切换视图保留选择', async () => {
  const { store, owner, refs, put } = setup()
  const frequency = Array(256).fill(0)
  frequency[60] = 2
  frequency[90] = 3
  frequency[120] = 3
  const cumulative = frequency.map((_, index) => frequency.slice(0, index + 1).reduce((a, b) => a + b, 0))
  const lookup = cumulative.map(value => value === 8 ? 255 : value === 5 ? 128 : 0)
  put('frequency', frequencySchema, 256, 1, frequency)
  put('count', countSchema, 256, 1, cumulative)
  put('lookup', lookupSchema, 256, 1, lookup)
  put('scaled', scaledSchema, 256, 1, lookup.map(value => value === 128 ? 127.5 : value))
  const nodes = [
    artifactNode('frequency', '输入频数', frequencySchema, [artifactView('histogram', { data: 'frequency' })]),
    artifactNode('count', '累计计数', countSchema, [artifactView('gray-curve', { data: 'count' }, { prefix: true }),
      artifactView('gray-table', { data: 'count', frequency: 'frequency', count: 'count' }, { prefix: true })]),
    artifactNode('lookup', '整数映射', lookupSchema, [artifactView('gray-table', { data: 'lookup', scaled: 'scaled' }),
      artifactView('gray-match', { data: 'lookup' })]),
  ]
  const wrapper = mount(defineComponent({
    setup() {
      provideArtifactSelection()
      return () => h('div', nodes.map(node => h(PipelineDataView, { node, registry: pipelineRegistry, store, refs })))
    },
  }))
  try {
    const sections = wrapper.findAllComponents(PipelineDataView)
    const select = (index: number) => sections[index].get('select')
    const cursor = (index: number) => sections[index].get('input[type=number]')
    await cursor(0).setValue(90)
    await cursor(0).trigger('change')
    expect((cursor(1).element as HTMLInputElement).value).toBe('90')
    expect(sections[2].get('tr[data-gray="90"].current').text()).toContain('127.5')
    await select(1).setValue('gray-table')
    expect(sections[1].get('tr[data-gray="90"].current').text()).toContain('5')
    expect(sections[1].text()).toContain('累计 5 / 8')
    await select(2).setValue('gray-match')
    expect(sections[2].text()).toContain('90 → 128')
    expect(sections[2].text()).toContain('30 个输入级映射到 128')
  } finally {
    wrapper.unmount()
    store.release(owner)
  }
})

test('输入栅格选择坐标后联动浮点响应，显示补边来源及待量化状态', async () => {
  const { store, owner, refs, put } = setup()
  put('gray', gray, 3, 3, [1, 2, 3, 4, 5, 6, 7, 8, 9])
  put('weights', kernelSchema, 3, 3, [0, 0, 0, 0, 1, 0, 0, 0, 0])
  put('response', responseSchema, 3, 3, [1, 2, 3, 4, 5, 6, 7, 8, 9])
  const nodes = [
    artifactNode('gray', '输入', gray, [artifactView('pixel-grid', { data: 'gray' })]),
    artifactNode('response', '响应', responseSchema, [
      artifactView('convolution', { input: 'gray', kernel: 'weights', response: 'response', result: 'missing' },
        { border: 'reflect101' }, 'teaching-preview'),
    ]),
  ]
  const wrapper = mount(defineComponent({
    setup() {
      provideArtifactSelection()
      return () => h('div', nodes.map(node => h(PipelineDataView, { node, registry: pipelineRegistry, store, refs, showProvenance: true })))
    },
  }))
  try {
    for (const event of wrapper.findAllComponents(PipelineDataView)[0].findAll('input')) {
      await event.setValue(0)
      await event.trigger('change')
    }
    await flushPromises()
    const response = wrapper.findAllComponents(PipelineDataView)[1]
    expect(response.text()).toContain('原图坐标 (0, 0)')
    expect(response.get('td[title="来源 (1, 1)"]').text()).toContain('5')
    expect(response.text()).toContain('乘积之和 1 · 实际响应 1')
    expect(response.text()).toContain('8 位输出待运行')
    expect(response.text()).toContain('基于本次产物的讲解')
  } finally {
    wrapper.unmount()
    store.release(owner)
  }
})
