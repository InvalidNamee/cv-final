/** @vitest-environment node */
import { createRequire } from 'node:module'
import type { Mat } from '@techstark/opencv-js'
import { beforeAll, expect, test, vi } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { openCvExecutor } from '../../src/executors/opencv/operations'
import { decodeExperimentArtifact, encodeExperimentArtifact } from '../../src/executors/opencv/persistence'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { fastRing, matrix, valueAt, windowValues } from '../../src/renderers/shared/artifactValues'
import { imageSample } from '../fixtures/canny'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))

let cv: OpenCv
beforeAll(async () => {
  const binding = createRequire(import.meta.url)('@techstark/opencv-js/dist/opencv.js')
  const runtime = await new Promise<{ cv: OpenCv }>(resolve => binding.then((cv: OpenCv) => resolve({ cv })))
  cv = runtime.cv
  vi.mocked(loadOpenCv).mockResolvedValue(runtime)
})

async function execute(id: string, input: Mat, configure?: (parameters: ReturnType<typeof createParameterStore>) => void) {
  const plan = pipelineRegistry.resolve(id, openCvExecutor.id)
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const rgba = new cv.Mat()
  cv.cvtColor(input, rgba, cv.COLOR_GRAY2RGBA)
  const dataRef = store.put(owner, { value: rgba, schema: plan.data.get('original')!.schema, dispose: () => rgba.delete() })
  const sample = imageSample()
  const manager = createRunManager(pipelineRegistry, store, openCvExecutor.id, () => {})
  const params = createParameterStore(plan)
  configure?.(params)
  const snapshot = params.snapshot()
  const run = await manager.start(plan, { owner, sample: { ...sample, resources: [{ ...sample.resources[0], dataRef }] } }, snapshot)
  function close() { manager.clear(); store.release(owner) }
  if (run.status !== 'succeeded') {
    close()
    throw new Error(run.error)
  }
  return {
    snapshot, read: (id: string) => store.read(run.dataInstances[id].dataRef),
    node: (id: string) => matrix(store.read(run.dataInstances[id].dataRef))!, close,
  }
}

test('3、5、7 核权重已归一化，边缘反射窗口的乘积和等于 OpenCV 响应', async () => {
  const input = cv.matFromArray(3, 4, cv.CV_8U, [20, 30, 80, 20, 10, 100, 0, 20, 40, 220, 80, 7])
  try {
    for (const size of [3, 5, 7]) {
      const run = await execute('gaussian', input, store => store.set('kernel', size, 'gaussian-kernel'))
      try {
        const weights = run.node('weights')
        expect(run.snapshot.operationParameters['to-gray']).toEqual({})
        expect(weights.rows).toBe(size)
        expect(Array.from(weights.values).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6)
        for (const point of [{ x: 0, y: 0 }, { x: 1, y: 1 }]) {
          const window = windowValues(run.node('gray'), point, size, 'reflect101')
          if (point.x === 0) expect(window[size >> 1][(size >> 1) - 1]).toMatchObject({ x: 1, y: 0, padded: true, value: 30 })
          const sum = window.flat().reduce((total, pixel, i) => total + pixel.value * weights.values[i], 0)
          expect(valueAt(run.node('response'), point.x, point.y)).toBeCloseTo(sum, 4)
          expect(valueAt(run.node('smooth'), point.x, point.y)).toBe(Math.round(sum))
        }
      } finally { run.close() }
    }
  } finally { input.delete() }
})

test('均衡化使用实际查找表，数值产物保真往返，常量输入保留原灰度', async () => {
  for (const pixels of [[60, 60, 90, 90, 90, 120, 120, 120], Array(8).fill(90)]) {
    const input = cv.matFromArray(2, 4, cv.CV_8U, pixels)
    const reference = new cv.Mat()
    const run = await execute('histogram-equalization', input)
    try {
      cv.equalizeHist(input, reference)
      const lookup = run.node('lookup')
      if (pixels[0] === 60) {
        expect([60, 90, 120].map(i => run.node('count').values[i])).toEqual([2, 5, 8])
        expect(run.node('frequency').values[89]).toBe(0)
        expect(run.node('ratio').values[90]).toBe(.625)
        expect(run.node('scaled').values[90]).toBeCloseTo(127.5)
        expect(lookup.values[89]).toBe(0)
        expect(lookup.values[90]).toBe(128)
      }
      expect(Array.from(run.node('equalized').values)).toEqual(pixels.map(gray => lookup.values[gray]))
      expect(Array.from(run.node('equalized').values)).toEqual(Array.from(reference.data))
      expect(Array.from(run.node('after-frequency').values).reduce((a, b) => a + b, 0)).toBe(pixels.length)
      for (const id of ['frequency', 'count', 'ratio', 'scaled', 'lookup']) {
        const restored = await decodeExperimentArtifact(await encodeExperimentArtifact(run.read(id)))
        try {
          expect(matrix(restored)).toEqual(run.node(id))
        } finally { restored.dispose?.() }
      }
    } finally {
      reference.delete()
      input.delete()
      run.close()
    }
  }
})

test('均值核与锐化核分别保留有符号响应和 8 位转换结果', async () => {
  const input = cv.Mat.zeros(5, 5, cv.CV_8U)
  input.data[12] = 200
  try {
    for (const preset of ['均值核', '锐化核']) {
      const run = await execute('preset-convolution', input, store => store.set('kernel', preset, 'preset-kernel'))
      try {
        const signed = run.node('response')
        const output = run.node('filtered')
        if (preset === '锐化核') {
          expect(valueAt(signed, 2, 2)).toBe(1000)
          expect(valueAt(signed, 1, 2)).toBe(-200)
          expect(valueAt(output, 2, 2)).toBe(255)
          expect(valueAt(output, 1, 2)).toBe(0)
        } else {
          expect(valueAt(signed, 2, 2)).toBeCloseTo(200 / 9)
          expect(valueAt(output, 2, 2)).toBe(22)
        }
      } finally { run.close() }
    }
  } finally { input.delete() }
})

test('FAST 保留实际候选与筛选坐标，覆盖跨首尾连续段和零角点', async () => {
  const input = new cv.Mat(40, 40, cv.CV_8U, new cv.Scalar(40))
  input.data[820] = 100
  try {
    for (const threshold of [20, 100]) {
      const run = await execute('fast-corners', input, store => store.set('threshold', threshold))
      try {
        expect(Array.from(run.node('candidates').values)).toContain(threshold === 20 ? 20 : -1)
        expect(Array.from(run.node('kept').values)).toEqual(threshold === 20 ? [20, 20] : [-1, -1])
        expect(run.node('corners').channels).toBe(3)
        const restored = await decodeExperimentArtifact(await encodeExperimentArtifact(run.read('kept')))
        try { expect(matrix(restored)).toEqual(run.node('kept')) } finally { restored.dispose?.() }
      } finally { run.close() }
    }
    const image = matrix({ value: input, schema: { type: 'image', dtype: 'uint8' } })!
    const point = { x: 20, y: 20 }
    const initial = fastRing(image, point, 20)
    initial.slice(5, 12).forEach(({ x, y }) => { input.data[y * 40 + x] = 100 })
    const ring = fastRing(image, point, 20)
    expect(ring.map((item, i) => item.match ? i : -1).filter(i => i >= 0)).toEqual([0, 1, 2, 3, 4, 12, 13, 14, 15])
    expect(ring[5]).toMatchObject({ value: 100, state: 'neutral' })
  } finally { input.delete() }
})
