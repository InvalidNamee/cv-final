/** @vitest-environment node */
import { createRequire } from 'node:module'
import type { Mat } from '@techstark/opencv-js'
import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { openCvExecutor } from '../../src/executors/opencv/operations'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { imageSample } from '../fixtures/canny'
import { classifiedEdges, squaredGradient } from '../../src/operations/opencv/definitions'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))
let cv: OpenCv
beforeAll(async () => {
  const binding = createRequire(import.meta.url)('@techstark/opencv-js/dist/opencv.js')
  const wrapped = await new Promise<{ cv: OpenCv }>(resolve => binding.then((cv: OpenCv) => resolve({ cv })))
  cv = wrapped.cv
  vi.mocked(loadOpenCv).mockResolvedValue(wrapped)
})
afterEach(() => vi.restoreAllMocks())

async function execute(low = 50, high = 150) {
  const plan = pipelineRegistry.resolve('canny', openCvExecutor.id)
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const image = new cv.Mat(128, 160, cv.CV_8UC4)
  image.setTo(new cv.Scalar(30, 30, 30, 255))
  cv.rectangle(image, new cv.Point(4, 2), new cv.Point(38, 48), new cv.Scalar(210, 145, 70, 255), -1)
  cv.circle(image, new cv.Point(90, 70), 25, new cv.Scalar(50, 50, 50, 255), -1)
  const dataRef = store.put(owner, { value: image, schema: plan.data.get('original')!.schema, dispose: () => image.delete() })
  const sample = imageSample()
  const manager = createRunManager(pipelineRegistry, store, openCvExecutor.id, () => {})
  const parameters = createParameterStore(plan)
  parameters.set('low', low)
  parameters.set('high', high)
  const original = vi.spyOn(cv, 'Canny')
  const run = await manager.start(plan, {
    owner, sample: { ...sample, resources: [{ ...sample.resources[0], dataRef }] },
  }, parameters.snapshot())
  expect(original).not.toHaveBeenCalled()
  function read(id: string) { return store.read(run.dataInstances[id].dataRef).value as Mat }
  function close() { manager.clear(); store.release(owner) }
  return { run, read, close }
}

test.each([[50, 150], [10, 30]])('真实中间产物和旧 Canny 边缘逐像素对照 %i / %i', async (low, high) => {
  const { run, read, close } = await execute(low, high)
  const reference = new cv.Mat()
  try {
    expect(run.error).toBeUndefined()
    expect(run.status).toBe('succeeded')
    expect(read('gradient-x').type()).toBe(cv.CV_16S)
    expect(read('gradient-x').data16S.some(value => value < 0)).toBe(true)
    expect(read('angle').type()).toBe(cv.CV_32F)
    expect(read('component-labels').type()).toBe(cv.CV_32S)
    expect(cv.countNonZero(read('thinned'))).toBeGreaterThan(0)
    expect(new Set(read('classes').data)).toContain(255)
    cv.Canny(read('smooth'), reference, low, high, 3, true)
    expect(read('edges').data).toEqual(reference.data)
  } finally {
    reference.delete()
    close()
  }
})

test('阈值等值保留正确级别，滞后连接保留对角相连的弱边并丢弃孤立弱边', async () => {
  async function invoke(id: string, port: string, output: string, schema: typeof squaredGradient | typeof classifiedEdges, value: Mat) {
    const ref = { id: 'input', storage: 'memory' as const, locator: 'input' }
    const implementation = openCvExecutor.implementations.find(entry => entry.spec.implementationId === id)!
    const outputs = pipelineRegistry.resolve('canny', openCvExecutor.id).sequence.find(op => op.definition.id === id)!.outputs
    const result = await implementation.invoke({
      inputs: { [port]: ref }, outputs, parameters: { low: 10, high: 20 },
      read: () => ({ schema, value }), signal: new AbortController().signal,
    })
    try {
      return {
        pixels: Array.from((result[output].value as Mat).data),
        labels: result.labels ? Array.from((result.labels.value as Mat).data32S) : [],
      }
    } finally {
      Object.values(result).forEach(value => value.dispose?.())
    }
  }
  const scores = cv.matFromArray(1, 5, cv.CV_32F, [0, 100, 101, 400, 401])
  const classes = cv.matFromArray(4, 4, cv.CV_8UC1, [255, 0, 0, 127, 0, 127, 0, 0, 0, 0, 127, 0, 0, 0, 0, 0])
  try {
    expect((await invoke('edge-threshold', 'thinned', 'classes', squaredGradient, scores)).pixels).toEqual([0, 0, 127, 127, 255])
    const { pixels, labels } = await invoke('edge-hysteresis', 'classes', 'edges', classifiedEdges, classes)
    expect(pixels).toEqual([255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0])
    expect(labels[0]).toBe(labels[5])
    expect(labels[0]).toBe(labels[10])
    expect(labels[3]).toBeGreaterThan(0)
    expect(labels[3]).not.toBe(labels[0])
  } finally { scores.delete(); classes.delete() }
})

test('执行库出错时报告对应操作并放弃本次产物', async () => {
  vi.spyOn(cv, 'connectedComponents').mockImplementationOnce(() => { throw new Error('处理失败') })
  const { run, close } = await execute()
  expect(run.status).toBe('failed')
  expect(run.operationStates['link-edges']).toMatchObject({ status: 'failed', message: '处理失败' })
  expect(run.dataInstances).toEqual({})
  close()
})
