import 'fake-indexeddb/auto'
import { mount } from '@vue/test-utils'
import { expect, test } from 'vitest'
import { pipelineRegistry as registry } from '../../src/app/pipelineRegistry'
import type { SegmentationResult } from '../../src/api/segmentation'
import SegmentationCompare from '../../src/workspace/SegmentationCompare.vue'

const deep = 'deeplabv3_resnet50'
const light = 'lraspp_mobilenet_v3_large'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAYoz4bQAAAAASUVORK5CYII='

function run(algorithm: string, foreground: number, allBackground = false): SegmentationResult {
  return {
    algorithm, name: algorithm, family: 'test', group: 'deep', paradigm: 'deep', labelSpace: 'voc-21',
    backend: 'mps', deviceFallback: null, params: {},
    input: { width: 320, height: 240 },
    classes: foreground > 0 ? [{
      index: 15, label: 'person', labelZh: '人', color: [192, 128, 128], pixelCount: Math.round(76800 * foreground),
      share: foreground,
    }] : [],
    foregroundShare: foreground, allBackground, message: allBackground ? '全部为背景' : null,
    artifacts: {
      semantic: { kind: 'semantic', classes: [], palette: [], originalPreviewBase64: png, fullMaskBase64: png, classMasks: {},
        edgesBase64: png, indexMapBase64: png, foregroundShare: foreground, allBackground,
        width: 320, height: 240, previewWidth: 320, previewHeight: 240, message: null },
      edge: { edgesBase64: png },
    },
    timingMs: { decodeMs: 1, preprocessMs: 2, inferenceMs: 10, postprocessMs: 1, totalMs: 14 },
  }
}


function complete(sampleId: string, algorithmId: string, foreground: number) {
  const result = run(algorithmId, foreground, !foreground)
  return {
    sampleId, run: { sampleId, algorithmId, status: 'succeeded' as const },
    output: { ...result, ...result.artifacts.semantic, classes: result.classes, message: result.message },
  }
}

test('同图两个最终节点完成后才展示对照，推理和总耗时分别显示', async () => {
  const wrapper = mount(SegmentationCompare, { props: { registry, sampleId: 'a' } })
  expect(wrapper.text()).toContain('分别运行 DeepLabV3 与 LRASPP')
  await wrapper.setProps(complete('a', deep, 0.4))
  expect(wrapper.text()).toContain('运行 LRASPP 后即可对照')
  await wrapper.setProps({ sampleId: 'b' })
  expect(wrapper.text()).toContain('分别运行')
  await wrapper.setProps(complete('b', light, 0))
  expect(wrapper.text()).toContain('运行 DeepLabV3 后即可对照')
  const next = complete('b', deep, 0.3)
  await wrapper.setProps({ ...next, run: { ...next.run, status: 'partial' } })
  expect(wrapper.findAll('.compare-card')).toHaveLength(0)
  await wrapper.setProps(next)
  const cards = wrapper.findAll('.compare-card')
  expect(cards).toHaveLength(2)
  expect(cards[0].text()).toContain('MPS')
  expect(cards[0].text()).toContain('总耗时 14.0 ms')
  expect(cards[0].text()).toContain('推理 10.0 ms')
  expect(cards[0].text()).toContain('前景 30.0%')
  expect(cards[0].text()).toContain('人 · person')
  expect(cards[1].text()).toContain('未分出前景')
  expect(wrapper.find('img[alt="DeepLabV3 掩码边界"]').exists()).toBe(true)
  wrapper.unmount()
})

test('连续切换素材不保留旧对照，迟到结果不能写入当前素材', async () => {
  const wrapper = mount(SegmentationCompare, { props: { registry, sampleId: '0' } })
  for (let i = 0; i < 12; i++) {
    await wrapper.setProps(complete(String(i), deep, 0.3))
    expect(wrapper.text()).toContain('当前素材已运行 DeepLabV3')
  }
  await wrapper.setProps({ ...complete('11', light, 0.1), sampleId: '0' })
  expect(wrapper.text()).toContain('分别运行')
  await wrapper.setProps(complete('0', light, 0.1))
  expect(wrapper.findAll('.compare-card')).toHaveLength(0)
  wrapper.unmount()
})
