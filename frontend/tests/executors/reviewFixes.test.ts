/** @vitest-environment node */
import { createRequire } from 'node:module'
import { computed, ref } from 'vue'
import type { Mat } from '@techstark/opencv-js'
import { beforeAll, expect, test, vi } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { useSelectionStore } from '../../src/stores/selection-store'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore, restoreParameterStore } from '../../src/core/parameters/parameter-store'
import { resultKey } from '../../src/core/execution/resultCache'
import { openCvExecutor, renderImagePreview } from '../../src/executors/opencv/operations'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { encodeExperimentArtifact, decodeExperimentArtifact } from '../../src/executors/opencv/persistence'
import { integralSchema } from '../../src/operations/opencv/basic'
import { bowCentersSchema, descriptorSchema, vectorSchema } from '../../src/operations/opencv/features'
import { gray, rgba } from '../../src/operations/opencv/schemas'
import { responseSchema } from '../../src/operations/opencv/teaching'
import { matrix, windowValues } from '../../src/renderers/shared/artifactValues'
import { imageSample } from '../fixtures/canny'
import { runOperation, runOperationWithInputs } from '../fixtures/opencvOperation'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))
let cv: OpenCv
beforeAll(async () => {
  const binding = createRequire(import.meta.url)('@techstark/opencv-js/dist/opencv.js')
  const runtime = await new Promise<{ cv: OpenCv }>(resolve => binding.then((cv: OpenCv) => resolve({ cv })))
  cv = runtime.cv
  vi.mocked(loadOpenCv).mockResolvedValue(runtime)
})

function pipeline(id: string, input: Mat) {
  const plan = pipelineRegistry.resolve(id, openCvExecutor.id)
  const store = createDataStore()
  const owner = store.createOwner('review-regression')
  const dataRef = store.put(owner, { schema: rgba, value: input })
  const sample = imageSample()
  const source = { owner, sample: { ...sample, resources: [{ ...sample.resources[0], schema: rgba, dataRef }] } }
  const manager = createRunManager(pipelineRegistry, store, openCvExecutor.id, () => {})
  const parameters = createParameterStore(plan)
  return {
    plan, parameters, store,
    async run() {
      const run = await manager.start(plan, source, parameters.snapshot())
      expect(run.status, run.error).toBe('succeeded')
      return {
        run,
        data: (id: string) => matrix(store.read(run.dataInstances[id].dataRef))!,
      }
    },
    close() { manager.clear(); store.release(owner) },
  }
}

test.each(['edge-derivative', 'gabor-enhancement'])('%s 最终显示对负响应取绝对值并饱和', async id => {
  const plan = pipelineRegistry.resolve(id, openCvExecutor.id)
  const operation = plan.sequence.find(op => op.outputs.get('image')?.id === 'image')!
  const input = cv.matFromArray(1, 6, cv.CV_32F, [-300, -100, -20, 0, 20, 300])
  const run = await runOperation(cv, operation.definition.id, responseSchema, input)
  try { expect(Array.from(run.node('image').values)).toEqual([255, 100, 20, 0, 20, 255]) }
  finally { run.close(); input.delete() }
})

test('经典卷积仍把负响应截为零', async () => {
  const input = cv.matFromArray(1, 3, cv.CV_32F, [-100, 20, 300])
  const run = await runOperation(cv, 'quantize-image', responseSchema, input)
  try { expect(Array.from(run.node('image').values)).toEqual([0, 20, 255]) }
  finally { run.close(); input.delete() }
})

test.each([3, 5, 7])('中值输出保存实际 %i 邻域供历史证据使用', async kernel => {
  const input = cv.Mat.zeros(7, 7, cv.CV_8U)
  const run = await runOperation(cv, 'median-filter', gray, input, { kernel })
  try { expect(run.read('image').metadata?.parameters).toEqual({ kernel }) }
  finally { run.close(); input.delete() }
})

test('Harris 修改共享 k 同时更新响应、选点与标记', async () => {
  const input = new cv.Mat(64, 64, cv.CV_8UC4)
  for (let i = 0; i < 64 * 64; i++) {
    const v = (i * 97 + (i * i * 13) % 251) % 256
    input.data.set([v, v, v, 255], i * 4)
  }
  const app = pipeline('harris', input)
  const grayInput = new cv.Mat()
  const expected = new cv.Mat()
  const mask = new cv.Mat()
  try {
    app.parameters.set('k', 0.1)
    const snapshot = app.parameters.snapshot()
    expect(snapshot.operationParameters['harris-response'].k).toBe(0.1)
    expect(snapshot.operationParameters['harris-select'].k).toBe(0.1)
    const restored = restoreParameterStore(app.plan, snapshot)
    expect(restored.snapshot.operationParameters['harris-select'].k).toBe(0.1)
    const first = await app.run()
    const firstResponse = Array.from(first.data('response').values)
    cv.cvtColor(input, grayInput, cv.COLOR_RGBA2GRAY)
    cv.goodFeaturesToTrack(grayInput, expected, 100, 0.05, 5, mask, 3, true, 0.1)
    const expectedPoints = Array.from(expected.data32F).map(Math.round)
    expect(Array.from(first.data('points').values)).toEqual(expectedPoints.length ? expectedPoints : [-1, -1])
    app.parameters.set('k', 0.01)
    const second = await app.run()
    expect(Array.from(second.data('response').values)).not.toEqual(firstResponse)
    for (const id of ['response', 'points', 'corners']) expect(second.run.dataInstances[id].runId).toBe(second.run.id)
    cv.goodFeaturesToTrack(grayInput, expected, 100, 0.05, 5, mask, 3, true, 0.01)
    const nextPoints = Array.from(expected.data32F).map(Math.round)
    expect(Array.from(second.data('points').values)).toEqual(nextPoints.length ? nextPoints : [-1, -1])
  } finally { app.close(); input.delete(); grayInput.delete(); expected.delete(); mask.delete() }
})

test.each(['gabor-enhancement', 'gabor-bank'])('%s 每个方向的边界证据与实际响应一致', async id => {
  const input = cv.matFromArray(9, 9, cv.CV_8U, Array.from({ length: 81 }, (_, i) => i * 3))
  const rgbaInput = new cv.Mat()
  cv.cvtColor(input, rgbaInput, cv.COLOR_GRAY2RGBA)
  const app = pipeline(id, rgbaInput)
  try {
    const result = await app.run()
    let checked = 0
    for (const node of app.plan.data.values()) {
      for (const view of node.renderers.filter(view => view.rendererId === 'gabor')) {
        checked++
        const bindings = view.bindings!
        const weights = result.data(bindings.kernel)
        const data = result.data(bindings.input)
        const response = result.data(bindings.response)
        for (const point of [{ x: 0, y: 0 }, { x: 8, y: 8 }]) {
          const window = windowValues(data, point, weights.cols, String(view.options?.border ?? 'replicate')).flat()
          const sum = window.reduce((sum, cell, i) => sum + cell.value * weights.values[i], 0)
          expect(response.values[point.y * 9 + point.x]).toBeCloseTo(sum, 2)
        }
      }
    }
    expect(checked).toBe(id === 'gabor-bank' ? 4 : 1)
    if (id === 'gabor-bank') {
      const selection = useSelectionStore({
        plan: app.plan, projection: projectPipeline(app.plan), fields: app.parameters.fields,
        store: app.store, source: ref(), refs: computed(() => ({})), readValues: () => ({}),
      })
      expect(selection.collapsedStages.value.size).toBe(3)
      const energy = Array.from(result.data('energy').values)
      selection.expandAllStages()
      expect(selection.collapsedStages.value.size).toBe(0)
      expect(Array.from(result.data('energy').values)).toEqual(energy)
      expect(Array.from((await app.run()).data('energy').values)).toEqual(energy)
      selection.dispose()
    }
  } finally { app.close(); input.delete(); rgbaInput.delete() }
})

test('中值产物序列化恢复实际核参数，旧版无参数缓存不会命中新版', async () => {
  const input = cv.Mat.zeros(7, 7, cv.CV_8U)
  const run = await runOperation(cv, 'median-filter', gray, input, { kernel: 7 })
  try {
    const serialized = await encodeExperimentArtifact(run.read('image'))
    const restored = await decodeExperimentArtifact(structuredClone(serialized))
    try { expect(restored.metadata?.parameters).toEqual({ kernel: 7 }) }
    finally { restored.dispose?.() }
    const plan = pipelineRegistry.resolve('median-filter', 'opencv-wasm')
    const operation = plan.operations.get('apply-median')!
    const implementation = pipelineRegistry.implementation(operation.implementation)!
    const key = resultKey(operation, implementation, 'opencv-wasm', { input: 'gray' }, { kernel: 7 })
    const legacy = { ...operation, definition: { ...operation.definition, version: '1.0.0' } }
    expect(key).toBeDefined()
    expect(key).not.toBe(resultKey(legacy, implementation, 'opencv-wasm', { input: 'gray' }, { kernel: 7 }))
  } finally { run.close(); input.delete() }
})

test('词袋保存逐描述子最近词分配且频数逐项吻合', async () => {
  const descriptors = new cv.Mat(3, 32, cv.CV_8U)
  descriptors.data.fill(0); descriptors.data.fill(255, 32, 64); descriptors.data.fill(10, 64)
  const centers = new cv.Mat(2, 32, cv.CV_32F)
  centers.data32F.fill(0); centers.data32F.fill(255, 32)
  const run = await runOperationWithInputs(cv, 'bow-histogram', {
    input: { schema: descriptorSchema, mat: descriptors }, centers: { schema: bowCentersSchema, mat: centers },
  })
  try {
    expect(Array.from(run.node('assignments').values)).toEqual([0, 1, 0])
    expect(Array.from(run.node('histogram').values)).toEqual([2, 1])
    const plan = pipelineRegistry.resolve('bow', 'opencv-wasm')
    const node = plan.data.get('assignments')!
    expect(node.renderers.some(view => view.rendererId === 'data-table')).toBe(true)
    expect(plan.steps.some(step => step.dataNodeIds?.includes(node.id))).toBe(true)
  } finally { run.close(); descriptors.delete(); centers.delete() }
})

test('词袋空描述子输出空分配与零频数', async () => {
  const descriptors = new cv.Mat(0, 32, cv.CV_8U)
  const centers = cv.Mat.zeros(2, 32, cv.CV_32F)
  const run = await runOperationWithInputs(cv, 'bow-histogram', {
    input: { schema: descriptorSchema, mat: descriptors }, centers: { schema: bowCentersSchema, mat: centers },
  })
  try {
    expect(run.node('assignments').rows).toBe(0)
    expect(Array.from(run.node('histogram').values)).toEqual([0, 0])
    const restored = await decodeExperimentArtifact(await encodeExperimentArtifact(run.read('assignments')))
    try {
      const empty = matrix(restored)!
      expect([empty.rows, empty.cols, empty.values.length]).toEqual([0, 1, 0])
    } finally { restored.dispose?.() }
  } finally { run.close(); descriptors.delete(); centers.delete() }
})

test('特征融合展示分别归一化的源向量和完整拼接值', async () => {
  const input = new cv.Mat(16, 16, cv.CV_8UC4, new cv.Scalar(120, 120, 120, 255))
  const app = pipeline('feature-fusion', input)
  try {
    const result = await app.run()
    const fusion = app.plan.operations.get('fusion')!
    const left = Array.from(result.data(fusion.inputs.get('left')!.id).values)
    const right = Array.from(result.data(fusion.inputs.get('right')!.id).values)
    expect(left.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1)
    expect(right.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1)
    expect(left[120]).toBe(1)
    expect(Array.from(result.data('fused').values)).toEqual([...left, ...right])
  } finally { app.close(); input.delete() }
})

test.each([[1, 2, 1], [0, 0, 0]])('向量归一化处理实际值及零向量 %j', async (...values) => {
  const input = cv.matFromArray(3, 1, cv.CV_32F, values)
  const run = await runOperation(cv, 'normalize-vector', vectorSchema, input)
  try {
    const sum = values.reduce((a, b) => a + b, 0)
    expect(Array.from(run.node('normalized').values)).toEqual(values.map(value => sum ? value / sum : 0))
  } finally { run.close(); input.delete() }
})

test.each([[0, 100000, 200000], [0, 0, 0]])('积分预览按最大值缩放且不改原值 %j', async (...values) => {
  const input = cv.matFromArray(1, 3, cv.CV_32S, values)
  let pixels: number[] = []
  const imshow = vi.spyOn(cv, 'imshow').mockImplementation((_canvas, mat) => { pixels = Array.from(mat.data) })
  vi.stubGlobal('document', { createElement: () => ({ toBlob: (done: (blob: Blob) => void) => done(new Blob(['preview'])) }) })
  try {
    await renderImagePreview({ schema: integralSchema, value: input })
    expect(pixels).toEqual(values[2] ? [0, 128, 255] : [0, 0, 0])
    expect(Array.from(input.data32S)).toEqual(values)
  } finally { imshow.mockRestore(); vi.unstubAllGlobals(); input.delete() }
})
