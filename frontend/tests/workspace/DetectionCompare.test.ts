import 'fake-indexeddb/auto'
import { mount } from '@vue/test-utils'
import { afterEach, expect, test, vi } from 'vitest'
import { experimentDatabase as db } from '../../src/app/experimentDatabase'
import { pipelineRegistry as registry } from '../../src/app/pipelineRegistry'
import { currentKey } from '../../src/core/data/experimentCache'
import { artifactKey } from '../../src/core/data/artifacts'
import { detectionOutputPayload } from '../../src/operations/backend/detection'
import type { DetectionResult } from '../../src/api/detection'
import DetectionCompare from '../../src/workspace/DetectionCompare.vue'

const faster = 'fasterrcnn_resnet50_fpn_v2'
const yolo = 'yolov8n'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAYoz4bQAAAAASUVORK5CYII='

function run(algorithm: string, count: number, scoreThreshold: number): DetectionResult {
  return {
    algorithm, name: algorithm, family: 'test', group: 'deep', paradigm: 'deep', labelSpace: 'coco-80',
    backend: 'mps', deviceFallback: null, params: { scoreThreshold, nmsThreshold: 0.5, maxDetections: 20 },
    input: { width: 320, height: 240 },
    detections: Array.from({ length: count }, (_, index) => ({
      box: [index + 1, 2, 40, 90] as [number, number, number, number], classIndex: 15, label: 'cat', labelZh: '猫', score: 0.8,
    })),
    detectionCount: count, candidates: null, empty: count === 0, message: null,
    artifacts: {
      overlay: { imageBase64: png, width: 320, height: 240, previewWidth: 320, previewHeight: 240, previewScale: 1, boxes: [] },
    },
    timingMs: { decodeMs: 1, preprocessMs: 1, inferenceMs: 10, postprocessMs: 1, totalMs: 13 },
  }
}


async function save(sampleId: string, algorithm: string, version = registry.algorithm(algorithm)!.version) {
  const key = currentKey(algorithm, 'object-detection', sampleId, version, 'python-backend')
  const detections = key + '-output'
  const result = algorithm === faster ? run(faster, 2, 0.5) : run(yolo, 1, 0.25)
  await db.write([
    [key, { sampleId, algorithmVersion: version, status: 'succeeded', steps: [{ status: 'succeeded', artifacts: { detections } }] }],
    [artifactKey(detections), { kind: 'json', schema: { type: 'detection-output' }, value: detectionOutputPayload(result) }],
  ])
}

afterEach(async () => {
  await db.atomic(store => store.clear())
})

test('刷新读取当前素材两份兼容记录，换图立即清空，旧版本不配对', async () => {
  await save('a', faster)
  await save('a', yolo)
  await save('b', yolo)
  await save('b', faster, 'old')
  const wrapper = mount(DetectionCompare, { props: { registry, sampleId: 'a' } })
  await vi.waitFor(() => expect(wrapper.findAll('.compare-card')).toHaveLength(2))
  const cards = wrapper.findAll('.compare-card')
  expect(cards).toHaveLength(2)
  expect(cards[0].text()).toContain('检测 2 个')
  expect(cards[0].text()).toContain('MPS')
  expect(cards[0].text()).toContain('分数阈值 0.5')
  expect(cards[0].text()).toContain('最大检测数 20')
  expect(cards[0].text()).toContain('总耗时 13.0 ms')
  expect(cards[0].text()).toContain('推理 10.0 ms')
  expect(cards[0].text()).toContain('猫 · cat')
  expect(cards[1].text()).toContain('检测 1 个')
  expect(cards[1].text()).toContain('分数阈值 0.25')

  await wrapper.setProps({ sampleId: 'b' })
  expect(wrapper.findAll('.compare-card')).toHaveLength(0)
  await vi.waitFor(() => expect(wrapper.text()).toContain('已运行 YOLOv8n'))
  expect(wrapper.text()).not.toContain('检测 2 个')
  await wrapper.setProps({ sampleId: 'a' })
  await vi.waitFor(() => expect(wrapper.findAll('.compare-card')).toHaveLength(2))
  wrapper.unmount()
})

test('连续切换素材后不保留旧模型结果，迟到的旧运行不覆盖当前素材', async () => {
  const wrapper = mount(DetectionCompare, { props: { registry, sampleId: '0' } })
  for (let i = 0; i < 12; i++) {
    const sampleId = String(i)
    await wrapper.setProps({ sampleId, run: { sampleId, algorithmId: faster, status: 'succeeded' },
      output: detectionOutputPayload(run(faster, i, 0.5)) })
    expect(wrapper.text()).toContain('已运行 Faster R-CNN')
  }
  await wrapper.setProps({ sampleId: '0', run: { sampleId: '11', algorithmId: yolo, status: 'succeeded' },
    output: detectionOutputPayload(run(yolo, 1, 0.25)) })
  expect(wrapper.text()).toContain('分别运行')
  wrapper.unmount()
})
