import type { KeyPointVector, Mat } from '@techstark/opencv-js'
import type { ExecutorRegistration, OperationCall, RuntimeValue } from '../../core/execution/contracts'
import type { PreviewValue } from '../../core/data/store'
import { openCvOperations } from '../../operations/opencv/definitions'
import { kernels, type KernelPreset } from '../../operations/opencv/teaching'
import { loadOpenCv, type OpenCv } from './runtime'
import { OPENCV_ENVIRONMENT, openCvSpec } from './spec'

async function readRgba(cv: OpenCv, value: unknown): Promise<Mat> {
  if (value instanceof cv.Mat) return value.clone()
  if (!(value instanceof Blob)) throw new Error('无法读取图像，请重新选择素材')
  const bitmap = await createImageBitmap(value).catch(() => {
    throw new Error('无法读取图像，请重新选择素材')
  })
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器无法读取图像数据')
    context.drawImage(bitmap, 0, 0)
    return cv.matFromImageData(context.getImageData(0, 0, bitmap.width, bitmap.height))
  } finally {
    bitmap.close()
  }
}

function readMat(cv: OpenCv, value: unknown) {
  if (!(value instanceof cv.Mat)) throw new Error('OpenCV 操作需要图像矩阵')
  return value
}

type Outputs = (port: string) => Mat
type Compute = (cv: OpenCv, read: (port: string) => unknown, output: Outputs, params: OperationCall['parameters'],
  connected: ReadonlyMap<string, unknown>) => void | Promise<void>

type FastOpenCv = OpenCv & {
  FastFeatureDetector: new () => {
    setThreshold(value: number): void
    setNonmaxSuppression(enabled: boolean): void
    setType(type: number): void
    detect(gray: Mat, points: KeyPointVector, mask: Mat): void
    delete(): void
  }
  FastFeatureDetector_TYPE_9_16: number
}

function adapter(implementationId: string, compute: Compute) {
  const definition = openCvOperations.find(operation => operation.id === implementationId)
  if (!definition) throw new Error('未定义 OpenCV 操作 ' + implementationId)
  return {
    spec: openCvSpec(implementationId),
    cacheable: true,
    async invoke(call: OperationCall) {
      const { cv } = await loadOpenCv()
      call.signal.throwIfAborted()
      const matrices = new Map<string, Mat>()
      function output(port: string) {
        let mat = matrices.get(port)
        if (!mat) {
          mat = new cv.Mat()
          matrices.set(port, mat)
        }
        return mat
      }
      try {
        await compute(cv, port => call.read(call.inputs[port]).value, output, call.parameters, call.outputs)
        call.signal.throwIfAborted()
        return Object.fromEntries([...matrices].map(([port, mat]) => {
          const target = definition.outputs.find(output => output.id === port)
          if (!target) throw new Error('未定义输出端口 ' + port)
          return [port, {
            value: mat, schema: target.schema, metadata: { width: mat.cols, height: mat.rows },
            dispose: () => mat.delete(),
          }]
        }))
      } catch (cause) {
        for (const mat of matrices.values()) mat.delete()
        throw cause
      }
    },
  }
}

function gaussianWeights(cv: OpenCv, size: number, weights: Mat) {
  const impulse = cv.Mat.zeros(size, size, cv.CV_32F)
  try {
    impulse.data32F[(size * size - 1) / 2] = 1
    cv.GaussianBlur(impulse, weights, new cv.Size(size, size), 0, 0, cv.BORDER_CONSTANT)
  } finally {
    impulse.delete()
  }
}

function detectPoints(cv: OpenCv, gray: Mat, threshold: number, suppress: boolean, output: Mat, candidates?: Mat) {
  const runtime = cv as FastOpenCv
  const detector = new runtime.FastFeatureDetector()
  const keypoints = new cv.KeyPointVector()
  const mask = new cv.Mat()
  try {
    detector.setThreshold(threshold)
    detector.setNonmaxSuppression(suppress)
    detector.setType(runtime.FastFeatureDetector_TYPE_9_16)
    detector.detect(gray, keypoints, mask)
    const points: number[] = []
    const allowed = candidates && new Set(Array.from({ length: candidates.rows }, (_, i) =>
      candidates.intAt(i, 1) * gray.cols + candidates.intAt(i, 0)))
    for (let i = 0; i < keypoints.size(); i++) {
      const { x, y } = keypoints.get(i).pt
      if (!allowed || allowed.has(y * gray.cols + x)) points.push(x, y)
    }
    output.create(Math.max(1, points.length / 2), 2, cv.CV_32S)
    output.data32S.set(points.length ? points : [-1, -1])
  } finally {
    detector.delete()
    keypoints.delete()
    mask.delete()
  }
}

export const openCvExecutor: ExecutorRegistration = {
  ...OPENCV_ENVIRONMENT,
  implementations: [
    adapter('grayscale', async (cv, read, output) => {
      const rgba = await readRgba(cv, read('input'))
      try {
        cv.cvtColor(rgba, output('gray'), cv.COLOR_RGBA2GRAY)
      } finally {
        rgba.delete()
      }
    }),
    adapter('gaussian', (cv, read, output, { kernel }, connected) => {
      const size = Number(kernel)
      const gray = readMat(cv, read('input'))
      if (!connected.has('weights')) {
        cv.GaussianBlur(gray, output('smooth'), new cv.Size(size, size), 0)
        return
      }
      const weights = output('weights')
      const response = output('response')
      gaussianWeights(cv, size, weights)
      cv.filter2D(gray, response, cv.CV_32F, weights)
      response.convertTo(output('smooth'), cv.CV_8U)
    }),
    adapter('gaussian-kernel', (cv, _read, output, { kernel }) => gaussianWeights(cv, Number(kernel), output('weights'))),
    adapter('preset-kernel', (cv, _read, output, { kernel }) => {
      const weights = output('weights')
      weights.create(3, 3, cv.CV_32F)
      weights.data32F.set(kernels[kernel as KernelPreset].flat())
    }),
    adapter('apply-kernel', (cv, read, output) => {
      cv.filter2D(readMat(cv, read('input')), output('response'), cv.CV_32F, readMat(cv, read('weights')))
    }),
    adapter('quantize-image', (cv, read, output) => {
      readMat(cv, read('response')).convertTo(output('image'), cv.CV_8U)
    }),
    adapter('gray-frequency', (cv, read, output) => {
      const images = new cv.MatVector()
      const mask = new cv.Mat()
      try {
        images.push_back(readMat(cv, read('input')))
        cv.calcHist(images, [0], mask, output('frequency'), [256], [0, 256])
      } finally {
        images.delete()
        mask.delete()
      }
    }),
    adapter('gray-cumulative', (cv, read, output) => {
      const integral = new cv.Mat()
      try {
        cv.integral(readMat(cv, read('frequency')), integral, cv.CV_64F)
        const counts = output('count')
        counts.create(256, 1, cv.CV_64F)
        // 积分图第一行和第一列为零，第二列保存累计计数。
        const data = counts.data64F
        const sums = integral.data64F
        for (let i = 0; i < data.length; i++) data[i] = sums[(i + 1) * 2 + 1]
        counts.convertTo(output('ratio'), cv.CV_64F, 1 / counts.data64F[255])
      } finally {
        integral.delete()
      }
    }),
    adapter('gray-scale', (cv, read, output) => {
      const ratio = readMat(cv, read('ratio'))
      const scaled = output('scaled')
      const first = ratio.data64F.find(value => value > 0)!
      if (first === 1) {
        scaled.create(256, 1, cv.CV_64F)
        scaled.data64F.set(Array.from({ length: 256 }, (_, gray) => gray))
        return
      }
      ratio.convertTo(scaled, cv.CV_64F, 1, -first)
      cv.threshold(scaled, scaled, 0, 0, cv.THRESH_TOZERO)
      scaled.convertTo(scaled, cv.CV_64F, 255 / (1 - first))
    }),
    adapter('gray-quantize', (cv, read, output) => {
      readMat(cv, read('scaled')).convertTo(output('lookup'), cv.CV_8U)
    }),
    adapter('gray-apply-lookup', (cv, read, output) => {
      cv.LUT(readMat(cv, read('input')), readMat(cv, read('lookup')), output('equalized'))
    }),
    adapter('fast-candidates', (cv, read, output, { threshold }) =>
      detectPoints(cv, readMat(cv, read('input')), Number(threshold), false, output('points'))),
    adapter('fast-suppress', (cv, read, output, { threshold }) =>
      detectPoints(cv, readMat(cv, read('input')), Number(threshold), true, output('points'), readMat(cv, read('candidates')))),
    adapter('fast-mark', (cv, read, output) => {
      const marked = output('corners')
      cv.cvtColor(readMat(cv, read('input')), marked, cv.COLOR_GRAY2RGB)
      const points = readMat(cv, read('points'))
      for (let row = 0; row < points.rows; row++) {
        const x = points.intAt(row, 0)
        if (x >= 0) cv.circle(marked, new cv.Point(x, points.intAt(row, 1)), 3, new cv.Scalar(255, 70, 20), 1)
      }
    }),
    adapter('sobel', (cv, read, output) => {
      const input = readMat(cv, read('input'))
      cv.Sobel(input, output('gradient-x'), cv.CV_16S, 1, 0, 3, 1, 0, cv.BORDER_REPLICATE)
      cv.Sobel(input, output('gradient-y'), cv.CV_16S, 0, 1, 3, 1, 0, cv.BORDER_REPLICATE)
    }),
    adapter('gradient-polar', (cv, read, output) => {
      const gx = new cv.Mat()
      const gy = new cv.Mat()
      const squareY = new cv.Mat()
      try {
        readMat(cv, read('gradient-x')).convertTo(gx, cv.CV_32F)
        readMat(cv, read('gradient-y')).convertTo(gy, cv.CV_32F)
        cv.cartToPolar(gx, gy, output('magnitude'), output('angle'), true)
        const squared = output('squared')
        cv.multiply(gx, gx, squared)
        cv.multiply(gy, gy, squareY)
        cv.add(squared, squareY, squared)
      } finally {
        gx.delete()
        gy.delete()
        squareY.delete()
      }
    }),
    adapter('nonmax', (cv, read, output) => {
      const runtime = cv as OpenCv & { Canny1?: (dx: Mat, dy: Mat, out: Mat, low: number, high: number, l2: boolean) => void }
      if (!runtime.Canny1) throw new Error('当前 OpenCV.js 无法运行梯度输入，请重试')
      const mask = new cv.Mat()
      try {
        runtime.Canny1(readMat(cv, read('gradient-x')), readMat(cv, read('gradient-y')), mask, 0, 0, true)
        const squared = readMat(cv, read('squared'))
        cv.bitwise_and(squared, squared, output('thinned'), mask)
      } finally {
        mask.delete()
      }
    }),
    adapter('edge-threshold', (cv, read, output, { low, high }) => {
      const thinned = readMat(cv, read('thinned'))
      const candidates = new cv.Mat()
      const strong = new cv.Mat()
      try {
        cv.threshold(thinned, candidates, Number(low) ** 2, 127, cv.THRESH_BINARY)
        cv.threshold(thinned, strong, Number(high) ** 2, 128, cv.THRESH_BINARY)
        cv.add(candidates, strong, candidates)
        candidates.convertTo(output('classes'), cv.CV_8U)
      } finally {
        candidates.delete()
        strong.delete()
      }
    }),
    adapter('edge-hysteresis', (cv, read, output, _parameters, connected) => {
      const classes = readMat(cv, read('classes'))
      const candidates = new cv.Mat()
      const savedLabels = connected.has('labels')
      const labels = savedLabels ? output('labels') : new cv.Mat()
      try {
        cv.threshold(classes, candidates, 0, 255, cv.THRESH_BINARY)
        const count = cv.connectedComponents(candidates, labels, 8, cv.CV_32S)
        const retained = new Uint8Array(count)
        const edges = output('edges')
        edges.create(classes.rows, classes.cols, cv.CV_8UC1)
        const ids = labels.data32S
        const pixels = classes.data
        for (let index = 0; index < pixels.length; index++) {
          if (pixels[index] === 255) retained[ids[index]] = 255
        }
        const result = edges.data
        for (let index = 0; index < result.length; index++) result[index] = retained[ids[index]]
      } finally {
        candidates.delete()
        if (!savedLabels) labels.delete()
      }
    }),
  ],
}

export async function renderImagePreview(data: RuntimeValue, options?: Readonly<Record<string, unknown>>): Promise<PreviewValue> {
  if (data.value instanceof Blob) {
    return { blob: data.value, schema: { type: 'encoded-image' }, metadata: { mediaType: data.value.type } }
  }
  const { cv } = await loadOpenCv()
  const mat = readMat(cv, data.value)
  const canvas = document.createElement('canvas')
  const display = ['float32', 'int16'].includes(data.schema.dtype ?? '') ? new cv.Mat() : undefined
  const magnitude = options?.sqrt ? new cv.Mat() : undefined
  try {
    if (magnitude) cv.sqrt(mat, magnitude)
    if (display) cv.convertScaleAbs(magnitude ?? mat, display, Number(options?.scale ?? 1))
    cv.imshow(canvas, display ?? mat)
  } finally {
    magnitude?.delete()
    display?.delete()
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('无法生成节点预览，请重试')
  return { blob, schema: { type: 'encoded-image', dtype: 'uint8' }, metadata: { ...data.metadata, mediaType: 'image/png' } }
}
