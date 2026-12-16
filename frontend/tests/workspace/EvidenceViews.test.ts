import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { expect, test } from 'vitest'
import { artifactNode, artifactView } from '../../src/algorithms/shared/classicImage'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import type { DataSchema } from '../../src/core/schema/data'
import { gray } from '../../src/operations/opencv/definitions'
import { orbKeypointsSchema, descriptorSchema } from '../../src/operations/opencv/features'
import { componentSchema, kernelSchema, pointsSchema, responseSchema } from '../../src/operations/opencv/teaching'
import PipelineDataView from '../../src/workspace/inspector/PipelineDataView.vue'
import { provideArtifactSelection } from '../../src/renderers/shared/artifactSelection'

const integralSchema: DataSchema = { type: 'image', shape: ['H', 'W'], dtype: 'int32', layout: 'integral' }

function setup() {
  const store = createDataStore()
  const owner = store.createOwner('evidence')
  const refs = Object.create(null)
  function put(id: string, schema: DataSchema, rows: number, cols: number, values: number[]) {
    refs[id] = store.put(owner, {
      schema,
      value: { rows, cols, channels: () => 1, data: values, data32F: values, data32S: values, data64F: values, data16S: values },
    })
  }
  return { store, owner, refs, put }
}

test('中值、积分、Harris 和 ORB 证据读取同一坐标的实际数据', () => {
  const { store, owner, refs, put } = setup()
  put('input', gray, 5, 5, Array.from({ length: 25 }, (_, index) => index))
  put('output', gray, 5, 5, Array.from({ length: 25 }, () => 12))
  put('integral', integralSchema, 6, 6, Array.from({ length: 36 }, (_, index) => (index % 6) * Math.floor(index / 6)))
  put('response', responseSchema, 5, 5, Array.from({ length: 25 }, (_, index) => index === 12 ? 100 : 0))
  put('kept', pointsSchema, 1, 2, [2, 2])
  put('keypoints', orbKeypointsSchema, 1, 4, [2, 2, 10, 45])
  put('descriptors', descriptorSchema, 1, 4, [1, 255, 16, 128])
  const nodes = [
    artifactNode('median', '中值', gray, [artifactView('median', { input: 'input', output: 'output' })]),
    artifactNode('integral', '积分', integralSchema, [artifactView('integral', { input: 'input', integral: 'integral' })]),
    artifactNode('harris', 'Harris', responseSchema, [artifactView('harris', {
      input: 'input', response: 'response', kept: 'kept',
    })]),
    artifactNode('orb', 'ORB', orbKeypointsSchema, [artifactView('orb', {
      input: 'input', keypoints: 'keypoints', descriptors: 'descriptors',
    })]),
    artifactNode('gabor', 'Gabor', responseSchema, [artifactView('gabor', {
      input: 'input', kernel: 'kernel', response: 'response',
    })]),
  ]
  put('kernel', kernelSchema, 3, 3, [0, 0, 0, 0, 1, 0, 0, 0, 0])
  const wrapper = mount(defineComponent({
    setup() {
      const selection = provideArtifactSelection()
      selection.pixel = { x: 2, y: 2 }
      selection.window = 3
      return () => h('div', nodes.map(node => h(PipelineDataView, { node, registry: pipelineRegistry, store, refs })))
    },
  }))
  try {
    const sections = wrapper.findAllComponents(PipelineDataView)
    expect(sections[0].text()).toContain('3×3 中值 12')
    expect(sections[0].text()).toContain('实际输出 12')
    expect(sections[1].text()).toContain('实际矩形和 25')
    expect(sections[2].text()).toContain('响应 100')
    expect(sections[2].text()).toContain('保留为角点')
    expect(sections[3].text()).toContain('尺寸 10')
    expect(sections[3].text()).toContain('方向 45°')
    expect(sections[3].text()).toContain('01 ff 10 80')
    expect(sections[4].text()).toContain('乘积之和')
    expect(sections[2].get('button').classes()).toContain('wb-btn')
    expect(sections[3].get('button').classes()).toContain('wb-btn')
    for (const table of wrapper.findAll('table')) {
      expect(table.classes()).toContain('wb-table')
    }
    for (const input of wrapper.findAll('input[type="number"]')) {
      expect(input.classes()).toContain('wb-input')
    }
  } finally {
    wrapper.unmount()
    store.release(owner)
  }
})

test('连通域数据使用 componentSchema 注册', () => {
  expect(componentSchema.type).toBe('labels')
  expect(pipelineRegistry.renderers.get('label-map')?.definition.supportedSchemas).toContainEqual({ type: 'labels' })
  expect(pipelineRegistry.renderers.get('median')?.definition.name).toBe('中值邻域')
  expect(pipelineRegistry.renderers.get('orb')?.definition.name).toBe('ORB 描述子')
})
