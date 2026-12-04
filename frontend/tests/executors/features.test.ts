/** @vitest-environment node */
import { createRequire } from 'node:module'
import type { Mat } from '@techstark/opencv-js'
import { beforeAll, expect, test, vi } from 'vitest'
import {
  bowCentersSchema, bowHistogramSchema, clusterCentersSchema, descriptorSchema, featureSamplesSchema,
  kmeansLabelsSchema, orbKeypointsSchema, vectorSchema,
} from '../../src/operations/opencv/features'
import { angle, gray, rgba } from '../../src/operations/opencv/schemas'
import { pointsSchema, responseSchema } from '../../src/operations/opencv/teaching'
import { loadOpenCv, type OpenCv } from '../../src/executors/opencv/runtime'
import { runOperation, runOperationWithInputs } from '../fixtures/opencvOperation'

vi.mock('../../src/executors/opencv/runtime', () => ({ loadOpenCv: vi.fn() }))

let cv: OpenCv
beforeAll(async () => {
  const binding = createRequire(import.meta.url)('@techstark/opencv-js/dist/opencv.js')
  const runtime = await new Promise<{ cv: OpenCv }>(resolve => binding.then((cv: OpenCv) => resolve({ cv })))
  cv = runtime.cv
  vi.mocked(loadOpenCv).mockResolvedValue(runtime)
})

function texture(size = 64) {
  const image = new cv.Mat(size, size, cv.CV_8UC1, new cv.Scalar(40))
  for (let y = 4; y < size - 8; y += 9) {
    for (let x = 4; x < size - 8; x += 11) {
      cv.rectangle(image, new cv.Point(x, y), new cv.Point(x + 6, y + 5), new cv.Scalar((x * 17 + y * 31) % 256), -1)
    }
  }
  for (let i = 0; i < image.data.length; i++) {
    image.data[i] = (image.data[i] * 3 + (i * 97 + (i % 13) * 41)) % 256
  }
  return image
}

test('Harris 响应和角点选择与库结果一致', async () => {
  const input = texture(48)
  const referenceResponse = new cv.Mat()
  const referencePoints = new cv.Mat()
  const mask = new cv.Mat()
  try {
    cv.cornerHarris(input, referenceResponse, 2, 3, 0.04)
    const response = await runOperation(cv, 'harris-response', gray, input, { k: 0.04 })
    try {
      expect(response.node('response').rows).toBe(48)
      expect(Array.from(response.node('response').values)).toEqual(Array.from(referenceResponse.data32F))
    } finally { response.close() }

    cv.goodFeaturesToTrack(input, referencePoints, 30, 0.02, 4, mask, 3, true, 0.04)
    const points = await runOperation(cv, 'harris-select', gray, input,
      { quality: 0.02, minDistance: 4, maxCorners: 30 })
    try {
      expect(points.node('points').rows).toBe(Math.max(1, referencePoints.rows))
      for (let i = 0; i < referencePoints.rows; i++) {
        expect(points.node('points').values[i * 2]).toBe(Math.round(referencePoints.data32F[i * 2]))
        expect(points.node('points').values[i * 2 + 1]).toBe(Math.round(referencePoints.data32F[i * 2 + 1]))
      }
    } finally { points.close() }
  } finally {
    input.delete()
    referenceResponse.delete()
    referencePoints.delete()
    mask.delete()
  }
})

test('ORB 输出关键点、描述子和零关键点空结果', async () => {
  const input = texture(128)
  const flat = new cv.Mat(32, 32, cv.CV_8UC1, new cv.Scalar(120))
  try {
    const run = await runOperation(cv, 'orb-detect', gray, input,
      { nfeatures: 200, scaleFactor: 1.2, nlevels: 8, edgeThreshold: 31, fastThreshold: 20 })
    try {
      const keypoints = run.node('keypoints')
      const descriptors = run.node('descriptors')
      expect(keypoints.cols).toBe(4)
      expect(keypoints.rows).toBeGreaterThan(1)
      expect(descriptors.rows).toBe(keypoints.rows)
      expect(descriptors.cols).toBe(32)
      expect(Array.from(keypoints.values).slice(2, 4).every(Number.isFinite)).toBe(true)
      const marked = await runOperationWithInputs(cv, 'orb-mark', {
        input: { schema: gray, mat: input },
        keypoints: { schema: orbKeypointsSchema, mat: run.read('keypoints').value as Mat },
      })
      try {
        expect(marked.node('image').channels).toBe(3)
        expect(marked.node('image').rows).toBe(128)
      } finally { marked.close() }
    } finally { run.close() }

    const empty = await runOperation(cv, 'orb-detect', gray, flat,
      { nfeatures: 200, scaleFactor: 1.2, nlevels: 8, edgeThreshold: 31, fastThreshold: 20 })
    try {
      expect(Array.from(empty.node('keypoints').values)).toEqual([-1, -1, 0, 0])
      expect(empty.node('descriptors').rows).toBe(0)
      expect(empty.node('descriptors').cols).toBe(32)
      const marked = runOperationWithInputs(cv, 'orb-mark', {
        input: { schema: gray, mat: flat },
        keypoints: { schema: orbKeypointsSchema, mat: empty.read('keypoints').value as Mat },
      })
      const markedRun = await marked
      try {
        expect(markedRun.node('image').channels).toBe(3)
      } finally { markedRun.close() }
    } finally { empty.close() }
  } finally {
    input.delete()
    flat.delete()
  }
})

test('K-Means 输出中心、标签和中心颜色量化图', async () => {
  const rgbaInput = new cv.Mat(2, 3, cv.CV_8UC4)
  rgbaInput.data.set([
    10, 10, 10, 255, 12, 10, 10, 255, 10, 12, 10, 255,
    220, 220, 220, 255, 222, 220, 220, 255, 220, 222, 220, 255,
  ])
  try {
    const features = await runOperation(cv, 'pixel-features', rgba, rgbaInput, { stride: 1 })
    try {
      expect([features.node('features').rows, features.node('features').cols]).toEqual([6, 3])
      const kmeans = await runOperation(cv, 'kmeans', featureSamplesSchema, features.read('features').value as Mat, { k: 2 })
      try {
        expect(kmeans.node('centers').rows).toBe(2)
        expect(kmeans.node('labels').rows).toBe(6)
        const labels = Array.from(kmeans.node('labels').values)
        expect(new Set(labels.slice(0, 3)).size).toBe(1)
        expect(new Set(labels.slice(3)).size).toBe(1)
        expect(labels[0]).not.toBe(labels[3])
        const quantized = await runOperationWithInputs(cv, 'quantize-colors', {
          input: { schema: rgba, mat: rgbaInput },
          centers: { schema: clusterCentersSchema, mat: kmeans.read('centers').value as Mat },
        })
        try {
          const colors = Array.from(quantized.node('image').values)
          expect(quantized.node('image').channels).toBe(4)
          for (let i = 0; i < colors.length; i += 4) expect([10, 220]).toContain(colors[i])
        } finally { quantized.close() }
      } finally { kmeans.close() }
    } finally { features.close() }
  } finally {
    rgbaInput.delete()
  }
})

test('视觉词袋词典和词频直方图', async () => {
  const descriptors = new cv.Mat(6, 32, cv.CV_8UC1)
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 32; col++) descriptors.data[row * 32 + col] = row < 3 ? col : 255 - col
  }
  try {
    const dictionary = await runOperation(cv, 'bow-dictionary', descriptorSchema, descriptors, { k: 2 })
    try {
      expect([dictionary.node('centers').rows, dictionary.node('centers').cols]).toEqual([2, 32])
      const histogram = await runOperationWithInputs(cv, 'bow-histogram', {
        input: { schema: descriptorSchema, mat: descriptors },
        centers: { schema: bowCentersSchema, mat: dictionary.read('centers').value as Mat },
      })
      try {
        expect(histogram.node('histogram').rows).toBe(2)
        expect(Array.from(histogram.node('histogram').values).reduce((a, b) => a + b, 0)).toBe(6)
      } finally { histogram.close() }
    } finally { dictionary.close() }
  } finally {
    descriptors.delete()
  }
})

test('方向直方图和特征拼接保留实际值', async () => {
  const angles = cv.matFromArray(2, 2, cv.CV_32F, [0, 90, 180, 270])
  const left = cv.matFromArray(4, 1, cv.CV_32F, [1, 2, 3, 4])
  const right = cv.matFromArray(4, 1, cv.CV_32F, [5, 6, 7, 8])
  try {
    const histogram = await runOperation(cv, 'angle-histogram', angle, angles)
    try {
      expect(histogram.node('histogram').rows).toBe(256)
      expect(Array.from(histogram.node('histogram').values).reduce((a, b) => a + b, 0)).toBe(4)
      expect(histogram.node('histogram').values[0]).toBe(1)
      expect(histogram.node('histogram').values[64]).toBe(1)
    } finally { histogram.close() }

    const fused = await runOperationWithInputs(cv, 'feature-fusion', {
      left: { schema: vectorSchema, mat: left },
      right: { schema: vectorSchema, mat: right },
    })
    try {
      expect([fused.node('fused').rows, fused.node('fused').cols]).toEqual([1, 8])
      expect(Array.from(fused.node('fused').values)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    } finally { fused.close() }
  } finally {
    angles.delete()
    left.delete()
    right.delete()
  }
})
