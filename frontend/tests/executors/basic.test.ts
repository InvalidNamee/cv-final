/** @vitest-environment node */
import { createRequire } from 'node:module'
import type { Mat } from '@techstark/opencv-js'
import { beforeAll, expect, test, vi } from 'vitest'
import { edgeKernelChoices, edgeKernels } from '../../src/operations/opencv/basic'
import { binary } from '../../src/operations/opencv/schemas'
import { gray, rgba } from '../../src/operations/opencv/schemas'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { responseSchema } from '../../src/operations/opencv/teaching'
import { runOperation, runOperationWithInputs } from '../fixtures/opencvOperation'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))

let cv: OpenCv
beforeAll(async () => {
  const binding = createRequire(import.meta.url)('@techstark/opencv-js/dist/opencv.js')
  const runtime = await new Promise<{ cv: OpenCv }>(resolve => binding.then((cv: OpenCv) => resolve({ cv })))
  cv = runtime.cv
  vi.mocked(loadOpenCv).mockResolvedValue(runtime)
})

test('颜色空间转换输出实际灰度与 HSV 通道', async () => {
  const input = new cv.Mat(1, 2, cv.CV_8UC4)
  input.data.set([255, 0, 0, 255, 0, 255, 0, 255])
  const reference = new cv.Mat()
  const rgb = new cv.Mat()
  const hsv = new cv.Mat()
  const channels = new cv.MatVector()
  const run = await runOperation(cv, 'color-space', rgba, input)
  try {
    cv.cvtColor(input, reference, cv.COLOR_RGBA2GRAY)
    cv.cvtColor(input, rgb, cv.COLOR_RGBA2RGB)
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV)
    cv.split(hsv, channels)
    expect(Array.from(run.node('gray').values)).toEqual(Array.from(reference.data))
    for (const [port, index] of [['hue', 0], ['saturation', 1], ['value', 2]] as const) {
      expect(Array.from(run.node(port).values)).toEqual(Array.from(channels.get(index).data))
    }
  } finally {
    run.close()
    channels.delete()
    hsv.delete()
    rgb.delete()
    reference.delete()
    input.delete()
  }
})

test('灰度归一化按实际最小最大值拉伸并保留常量图', async () => {
  const input = cv.matFromArray(1, 4, cv.CV_8U, [10, 20, 30, 100])
  const constant = cv.matFromArray(1, 2, cv.CV_8U, [50, 50])
  try {
    const run = await runOperation(cv, 'gray-normalize', gray, input)
    try {
      expect(Array.from(run.node('image').values)).toEqual([0, 28, 57, 255])
      expect(Array.from(run.node('stats').values)).toEqual([10, 100])
    } finally { run.close() }
    const flat = await runOperation(cv, 'gray-normalize', gray, constant)
    try {
      expect(Array.from(flat.node('image').values)).toEqual([50, 50])
      expect(Array.from(flat.node('stats').values)).toEqual([50, 50])
    } finally { flat.close() }
  } finally {
    input.delete()
    constant.delete()
  }
})

test('中值滤波和对比度调整输出实际库结果', async () => {
  const input = cv.matFromArray(3, 3, cv.CV_8U, [1, 9, 2, 8, 3, 7, 4, 6, 5])
  const medianReference = new cv.Mat()
  const contrastReference = new cv.Mat()
  try {
    cv.medianBlur(input, medianReference, 3)
    const median = await runOperation(cv, 'median-filter', gray, input, { kernel: 3 })
    try {
      expect(Array.from(median.node('image').values)).toEqual(Array.from(medianReference.data))
      expect(median.node('image').values[4]).toBe(5)
    } finally { median.close() }

    cv.convertScaleAbs(input, contrastReference, 2, 0)
    const contrast = await runOperation(cv, 'contrast-adjust', gray, input, { gain: 2 })
    try {
      expect(Array.from(contrast.node('image').values)).toEqual(Array.from(contrastReference.data))
      expect(Array.from(contrast.node('image').values)).toEqual([2, 18, 4, 16, 6, 14, 8, 12, 10])
    } finally { contrast.close() }
  } finally {
    medianReference.delete()
    contrastReference.delete()
    input.delete()
  }
})

test('边缘核生成实际系数和尺寸', async () => {
  const input = cv.Mat.zeros(1, 1, cv.CV_8U)
  try {
    for (const name of edgeKernelChoices) {
      const run = await runOperation(cv, 'edge-kernel', gray, input, { kernel: name })
      try {
        const node = run.node('weights')
        if (name === 'LoG') {
          expect([node.rows, node.cols]).toEqual([5, 5])
          const impulse = cv.Mat.zeros(5, 5, cv.CV_32F)
          const blurred = new cv.Mat()
          const reference = new cv.Mat()
          try {
            impulse.data32F[12] = 1
            cv.GaussianBlur(impulse, blurred, new cv.Size(5, 5), 0, 0, cv.BORDER_CONSTANT)
            cv.Laplacian(blurred, reference, cv.CV_32F)
            expect(Array.from(node.values)).toEqual(Array.from(reference.data32F))
            expect(node.values[12]).not.toBe(0)
          } finally {
            impulse.delete()
            blurred.delete()
            reference.delete()
          }
        } else {
          const expected = edgeKernels[name as Exclude<typeof name, 'LoG'>]
          expect([node.rows, node.cols]).toEqual([expected.length, expected[0].length])
          expect(Array.from(node.values)).toEqual(expected.flat())
        }
      } finally { run.close() }
    }
  } finally {
    input.delete()
  }
})

test('LoG 与 DoG 输出实际高斯、响应和显示图', async () => {
  const input = cv.matFromArray(5, 5, cv.CV_8U, [
    10, 20, 30, 40, 50, 60, 70, 80, 90, 100,
    110, 120, 130, 140, 150, 160, 170, 180, 190, 200,
    210, 220, 230, 240, 250,
  ])
  try {
    for (const mode of ['LoG', 'DoG'] as const) {
      const run = await runOperation(cv, 'log-dog', gray, input, { mode, size1: 3, size2: 7 })
      const firstReference = new cv.Mat()
      const secondReference = new cv.Mat()
      const responseReference = new cv.Mat()
      const imageReference = new cv.Mat()
      const firstFloat = new cv.Mat()
      const secondFloat = new cv.Mat()
      try {
        cv.GaussianBlur(input, firstReference, new cv.Size(3, 3), 0)
        if (mode === 'LoG') {
          firstReference.copyTo(secondReference)
          cv.Laplacian(firstReference, responseReference, cv.CV_32F)
        } else {
          cv.GaussianBlur(input, secondReference, new cv.Size(7, 7), 0)
          firstReference.convertTo(firstFloat, cv.CV_32F)
          secondReference.convertTo(secondFloat, cv.CV_32F)
          cv.subtract(firstFloat, secondFloat, responseReference)
        }
        cv.convertScaleAbs(responseReference, imageReference)
        expect(Array.from(run.node('first').values)).toEqual(Array.from(firstReference.data))
        expect(Array.from(run.node('second').values)).toEqual(Array.from(secondReference.data))
        expect(Array.from(run.node('response').values)).toEqual(Array.from(responseReference.data32F))
        expect(Array.from(run.node('image').values)).toEqual(Array.from(imageReference.data))
      } finally {
        firstReference.delete()
        secondReference.delete()
        responseReference.delete()
        imageReference.delete()
        firstFloat.delete()
        secondFloat.delete()
        run.close()
      }
    }
  } finally {
    input.delete()
  }
})

test('Gabor 核按方向生成，四方向响应组合为能量', async () => {
  const dummy = cv.Mat.zeros(1, 1, cv.CV_8U)
  const kernels: number[][] = []
  try {
    for (const theta of [0, 90]) {
      const run = await runOperation(cv, 'gabor-kernel', gray, dummy,
        { theta, kernel: 9, sigma: 2, lambda: 5, gamma: 0.5 })
      try {
        const node = run.node('weights')
        expect([node.rows, node.cols]).toEqual([9, 9])
        const values = Array.from(node.values)
        kernels.push(values)
        for (let y = 0; y < 9; y++) {
          for (let x = 0; x < 9; x++) {
            const mirror = theta === 0 ? (8 - y) * 9 + x : y * 9 + (8 - x)
            expect(values[y * 9 + x]).toBeCloseTo(values[mirror], 6)
          }
        }
      } finally { run.close() }
    }
    expect(kernels[0]).not.toEqual(kernels[1])

    const responses = [1, 2, 3, 4].map(value =>
      cv.matFromArray(3, 3, cv.CV_32F, Array(9).fill(value)))
    try {
      const inputs = Object.fromEntries(responses.map((mat, index) =>
        ['response-' + index, { schema: responseSchema, mat }]))
      const energy = await runOperationWithInputs(cv, 'gabor-energy', inputs)
      try {
        expect(Array.from(energy.node('energy').values)).toEqual(Array(9).fill(30))
      } finally { energy.close() }
    } finally {
      for (const mat of responses) mat.delete()
    }
  } finally {
    dummy.delete()
  }
})

test('积分图、二值化和连通域输出实际数据', async () => {
  const input = cv.matFromArray(3, 3, cv.CV_8U, [1, 2, 3, 4, 5, 6, 7, 8, 9])
  const integralReference = new cv.Mat()
  const binaryReference = new cv.Mat()
  const binaryInput = cv.Mat.zeros(5, 5, cv.CV_8U)
  for (const [x, y] of [[1, 1], [2, 1], [1, 2], [2, 2], [4, 4]]) binaryInput.data[y * 5 + x] = 255
  const labelsReference = new cv.Mat()
  const statsReference = new cv.Mat()
  const centroidsReference = new cv.Mat()
  const emptyInput = cv.Mat.zeros(4, 4, cv.CV_8U)
  try {
    cv.integral(input, integralReference, cv.CV_32S)
    const integral = await runOperation(cv, 'integral-image', gray, input)
    try {
      expect(integral.node('integral').rows).toBe(4)
      expect(integral.node('integral').cols).toBe(4)
      expect(Array.from(integral.node('integral').values)).toEqual(Array.from(integralReference.data32S))
      expect(integral.node('integral').values[15]).toBe(45)
    } finally { integral.close() }

    cv.threshold(input, binaryReference, 5, 255, cv.THRESH_BINARY)
    const threshold = await runOperation(cv, 'threshold-image', gray, input, { threshold: 5 })
    try {
      expect(Array.from(threshold.node('binary').values)).toEqual(Array.from(binaryReference.data))
      expect(Array.from(threshold.node('binary').values)).toEqual([0, 0, 0, 0, 0, 255, 255, 255, 255])
    } finally { threshold.close() }

    cv.connectedComponentsWithStats(binaryInput, labelsReference, statsReference, centroidsReference, 8, cv.CV_32S)
    const components = await runOperation(cv, 'connected-components', binary, binaryInput)
    try {
      expect(Array.from(components.node('labels').values)).toEqual(Array.from(labelsReference.data32S))
      expect(Array.from(components.node('stats').values)).toEqual(Array.from(statsReference.data32S))
      expect(components.node('stats').rows).toBe(statsReference.rows)
      expect(components.node('colored').channels).toBe(3)
      expect(components.node('colored').rows).toBe(5)
    } finally { components.close() }

    const empty = await runOperation(cv, 'connected-components', binary, emptyInput)
    try {
      expect(empty.node('stats').rows).toBe(1)
      expect(Array.from(empty.node('labels').values)).toEqual(Array(16).fill(0))
      expect(empty.node('colored').channels).toBe(3)
    } finally { empty.close() }
  } finally {
    input.delete()
    integralReference.delete()
    binaryReference.delete()
    binaryInput.delete()
    labelsReference.delete()
    statsReference.delete()
    centroidsReference.delete()
    emptyInput.delete()
  }
})

test('几何归一化输出同尺寸图像和实际仿射矩阵', async () => {
  const grayInput = cv.matFromArray(3, 4, cv.CV_8U, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110])
  const input: Mat = new cv.Mat()
  cv.cvtColor(grayInput, input, cv.COLOR_GRAY2RGBA)
  const run = await runOperation(cv, 'geometric-normalize', rgba, input, { angle: 0, scale: 1 })
  try {
    expect(run.node('image').rows).toBe(3)
    expect(run.node('image').cols).toBe(4)
    expect(Array.from(run.node('image').values)).toEqual(Array.from(input.data))
    expect(Array.from(run.node('matrix').values).map(value => Object.is(value, -0) ? 0 : value))
      .toEqual([1, 0, 0, 0, 1, 0])
  } finally {
    run.close()
    input.delete()
    grayInput.delete()
  }
})
