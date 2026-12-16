import type { KeyPointVector, Mat } from '@techstark/opencv-js'
import type { ExecutorRegistration, OperationCall, RuntimeValue } from '../../core/execution/contracts'
import type { PreviewValue } from '../../core/data/store'
import { edgeKernels, type EdgeKernelName } from '../../operations/opencv/basic'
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
            value: mat, schema: target.schema, metadata: { width: mat.cols, height: mat.rows, parameters: call.parameters },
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
    adapter('display-response', (cv, read, output) => {
      cv.convertScaleAbs(readMat(cv, read('response')), output('image'))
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
    adapter('color-space', async (cv, read, output) => {
      const rgba = await readRgba(cv, read('input'))
      const rgb = new cv.Mat()
      const hsv = new cv.Mat()
      const channels = new cv.MatVector()
      try {
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB)
        cv.cvtColor(rgb, output('gray'), cv.COLOR_RGB2GRAY)
        cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV)
        cv.split(hsv, channels)
        channels.get(0).copyTo(output('hue'))
        channels.get(1).copyTo(output('saturation'))
        channels.get(2).copyTo(output('value'))
      } finally {
        rgba.delete()
        rgb.delete()
        hsv.delete()
        channels.delete()
      }
    }),
    adapter('gray-normalize', (cv, read, output) => {
      const input = readMat(cv, read('input'))
      const { minVal, maxVal } = (cv.minMaxLoc as unknown as (src: Mat) => { minVal: number; maxVal: number })(input)
      const alpha = maxVal > minVal ? 255 / (maxVal - minVal) : 1
      input.convertTo(output('image'), cv.CV_8U, alpha, maxVal > minVal ? -minVal * alpha : 0)
      const stats = output('stats')
      stats.create(1, 2, cv.CV_32F)
      stats.data32F.set([minVal, maxVal])
    }),
    adapter('geometric-normalize', async (cv, read, output, { angle, scale }) => {
      const input = await readRgba(cv, read('input'))
      const transform = cv.getRotationMatrix2D(new cv.Point(input.cols / 2, input.rows / 2), Number(angle), Number(scale))
      try {
        transform.copyTo(output('matrix'))
        cv.warpAffine(input, output('image'), transform, new cv.Size(input.cols, input.rows),
          cv.INTER_LINEAR, cv.BORDER_REFLECT_101)
      } finally {
        input.delete()
        transform.delete()
      }
    }),
    adapter('median-filter', (cv, read, output, { kernel }) => {
      cv.medianBlur(readMat(cv, read('input')), output('image'), Number(kernel))
    }),
    adapter('contrast-adjust', (cv, read, output, { gain }) => {
      cv.convertScaleAbs(readMat(cv, read('input')), output('image'), Number(gain), 0)
    }),
    adapter('edge-kernel', (cv, _read, output, { kernel }) => {
      const weights = output('weights')
      const name = kernel as EdgeKernelName
      if (name === 'LoG') {
        const size = 5
        const impulse = cv.Mat.zeros(size, size, cv.CV_32F)
        const blurred = new cv.Mat()
        try {
          impulse.data32F[(size * size - 1) / 2] = 1
          cv.GaussianBlur(impulse, blurred, new cv.Size(size, size), 0, 0, cv.BORDER_CONSTANT)
          cv.Laplacian(blurred, weights, cv.CV_32F)
        } finally {
          impulse.delete()
          blurred.delete()
        }
        return
      }
      const values = edgeKernels[name]
      weights.create(values.length, values[0].length, cv.CV_32F)
      weights.data32F.set(values.flat())
    }),
    adapter('log-dog', (cv, read, output, { mode, size1, size2 }) => {
      const input = readMat(cv, read('input'))
      const first = output('first')
      const second = output('second')
      const response = output('response')
      cv.GaussianBlur(input, first, new cv.Size(Number(size1), Number(size1)), 0)
      if (mode === 'DoG') {
        cv.GaussianBlur(input, second, new cv.Size(Number(size2), Number(size2)), 0)
        const firstFloat = new cv.Mat()
        const secondFloat = new cv.Mat()
        try {
          first.convertTo(firstFloat, cv.CV_32F)
          second.convertTo(secondFloat, cv.CV_32F)
          cv.subtract(firstFloat, secondFloat, response)
        } finally {
          firstFloat.delete()
          secondFloat.delete()
        }
      } else {
        first.copyTo(second)
        cv.Laplacian(first, response, cv.CV_32F)
      }
      cv.convertScaleAbs(response, output('image'))
    }),
    adapter('gabor-kernel', (cv, _read, output, { theta, kernel, sigma, lambda, gamma }) => {
      const size = Number(kernel)
      const half = Math.floor(size / 2)
      const angle = Number(theta) * Math.PI / 180
      const cos = Math.cos(angle)
      const sin = Math.sin(angle)
      const values = new Float32Array(size * size)
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = x - half
          const dy = y - half
          const along = dx * cos + dy * sin
          const across = -dx * sin + dy * cos
          const envelope = Math.exp(-(along * along + Number(gamma) ** 2 * across * across) / (2 * Number(sigma) ** 2))
          values[y * size + x] = envelope * Math.cos(2 * Math.PI * along / Number(lambda))
        }
      }
      const weights = output('weights')
      weights.create(size, size, cv.CV_32F)
      weights.data32F.set(values)
    }),
    adapter('gabor-energy', (cv, read, output) => {
      const energy = output('energy')
      const squares: Mat[] = []
      try {
        for (let i = 0; i < 4; i++) {
          const square = new cv.Mat()
          cv.multiply(readMat(cv, read('response-' + i)), readMat(cv, read('response-' + i)), square)
          squares.push(square)
        }
        cv.add(squares[0], squares[1], energy)
        cv.add(energy, squares[2], energy)
        cv.add(energy, squares[3], energy)
      } finally {
        for (const square of squares) square.delete()
      }
    }),
    adapter('integral-image', (cv, read, output) => {
      cv.integral(readMat(cv, read('input')), output('integral'), cv.CV_32S)
    }),
    adapter('threshold-image', (cv, read, output, { threshold }) => {
      cv.threshold(readMat(cv, read('input')), output('binary'), Number(threshold), 255, cv.THRESH_BINARY)
    }),
    adapter('connected-components', (cv, read, output) => {
      const centroids = new cv.Mat()
      const scaled = new cv.Mat()
      const colored = new cv.Mat()
      try {
        cv.connectedComponentsWithStats(readMat(cv, read('binary')), output('labels'), output('stats'),
          centroids, 8, cv.CV_32S)
        cv.normalize(output('labels'), scaled, 0, 255, cv.NORM_MINMAX, cv.CV_8U)
        cv.applyColorMap(scaled, colored, cv.COLORMAP_JET)
        cv.cvtColor(colored, output('colored'), cv.COLOR_BGR2RGB)
      } finally {
        centroids.delete()
        scaled.delete()
        colored.delete()
      }
    }),
    adapter('harris-response', (cv, read, output, { k }) => {
      cv.cornerHarris(readMat(cv, read('input')), output('response'), 2, 3, Number(k))
    }),
    adapter('harris-select', (cv, read, output, { k, quality, minDistance, maxCorners }) => {
      const corners = new cv.Mat()
      const mask = new cv.Mat()
      try {
        cv.goodFeaturesToTrack(readMat(cv, read('input')), corners, Number(maxCorners), Number(quality),
          Number(minDistance), mask, 3, true, Number(k))
        const points = output('points')
        points.create(Math.max(1, corners.rows), 2, cv.CV_32S)
        if (!corners.rows) {
          points.data32S.set([-1, -1])
          return
        }
        const values = new Int32Array(corners.rows * 2)
        for (let i = 0; i < corners.rows; i++) {
          values[i * 2] = Math.round(corners.data32F[i * 2])
          values[i * 2 + 1] = Math.round(corners.data32F[i * 2 + 1])
        }
        points.data32S.set(values)
      } finally {
        corners.delete()
        mask.delete()
      }
    }),
    adapter('orb-detect', (cv, read, output, { nfeatures, scaleFactor, nlevels, edgeThreshold, fastThreshold }) => {
      const orb = new cv.ORB(Number(nfeatures), Number(scaleFactor), Number(nlevels), Number(edgeThreshold),
        0, 2, cv.ORB_HARRIS_SCORE, 31, Number(fastThreshold))
      const keypoints = new cv.KeyPointVector()
      const descriptors = new cv.Mat()
      const mask = new cv.Mat()
      try {
        orb.detectAndCompute(readMat(cv, read('input')), mask, keypoints, descriptors)
        const count = keypoints.size()
        const points = output('keypoints')
        points.create(Math.max(1, count), 4, cv.CV_32F)
        if (!count) {
          points.data32F.set([-1, -1, 0, 0])
          output('descriptors').create(0, 32, cv.CV_8U)
          return
        }
        const values = new Float32Array(count * 4)
        for (let i = 0; i < count; i++) {
          const keypoint = keypoints.get(i)
          values[i * 4] = keypoint.pt.x
          values[i * 4 + 1] = keypoint.pt.y
          values[i * 4 + 2] = keypoint.size
          values[i * 4 + 3] = keypoint.angle
        }
        points.data32F.set(values)
        descriptors.copyTo(output('descriptors'))
      } finally {
        orb.delete()
        keypoints.delete()
        descriptors.delete()
        mask.delete()
      }
    }),
    adapter('orb-mark', (cv, read, output) => {
      const marked = output('image')
      cv.cvtColor(readMat(cv, read('input')), marked, cv.COLOR_GRAY2RGB)
      const points = readMat(cv, read('keypoints'))
      for (let row = 0; row < points.rows; row++) {
        const x = points.data32F[row * 4]
        if (x < 0) continue
        const y = points.data32F[row * 4 + 1]
        const size = points.data32F[row * 4 + 2]
        const angle = points.data32F[row * 4 + 3] * Math.PI / 180
        const radius = Math.max(2, Math.round(size / 2))
        cv.circle(marked, new cv.Point(Math.round(x), Math.round(y)), radius, new cv.Scalar(255, 70, 20), 1)
        cv.line(marked, new cv.Point(Math.round(x), Math.round(y)),
          new cv.Point(Math.round(x + radius * Math.cos(angle)), Math.round(y + radius * Math.sin(angle))),
          new cv.Scalar(255, 70, 20), 1)
      }
    }),
    adapter('pixel-features', async (cv, read, output, { stride }) => {
      const rgba = await readRgba(cv, read('input'))
      const step = Math.max(1, Math.trunc(Number(stride)))
      const rows = Math.ceil(rgba.rows / step) * Math.ceil(rgba.cols / step)
      const features = output('features')
      features.create(rows, 3, cv.CV_32F)
      let index = 0
      try {
        for (let y = 0; y < rgba.rows; y += step) {
          for (let x = 0; x < rgba.cols; x += step) {
            const pixel = (y * rgba.cols + x) * 4
            features.data32F[index++] = rgba.data[pixel]
            features.data32F[index++] = rgba.data[pixel + 1]
            features.data32F[index++] = rgba.data[pixel + 2]
          }
        }
      } finally {
        rgba.delete()
      }
    }),
    adapter('kmeans', (cv, read, output, { k }) => {
      const criteria = new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER, 20, 1.0)
      cv.kmeans(readMat(cv, read('input')), Number(k), output('labels'), criteria, 3,
        (cv as unknown as { KMEANS_PP_CENTERS: number }).KMEANS_PP_CENTERS, output('centers'))
    }),
    adapter('quantize-colors', async (cv, read, output) => {
      const input = await readRgba(cv, read('input'))
      const centers = readMat(cv, read('centers'))
      const result = output('image')
      result.create(input.rows, input.cols, cv.CV_8UC4)
      try {
        for (let pixel = 0; pixel < input.rows * input.cols; pixel++) {
          const r = input.data[pixel * 4]
          const g = input.data[pixel * 4 + 1]
          const b = input.data[pixel * 4 + 2]
          let best = 0
          let bestDistance = Infinity
          for (let center = 0; center < centers.rows; center++) {
            const dr = r - centers.data32F[center * 3]
            const dg = g - centers.data32F[center * 3 + 1]
            const db = b - centers.data32F[center * 3 + 2]
            const distance = dr * dr + dg * dg + db * db
            if (distance < bestDistance) {
              best = center
              bestDistance = distance
            }
          }
          result.data[pixel * 4] = centers.data32F[best * 3]
          result.data[pixel * 4 + 1] = centers.data32F[best * 3 + 1]
          result.data[pixel * 4 + 2] = centers.data32F[best * 3 + 2]
          result.data[pixel * 4 + 3] = input.data[pixel * 4 + 3]
        }
      } finally {
        input.delete()
      }
    }),
    adapter('bow-dictionary', (cv, read, output, { k }) => {
      const descriptors = readMat(cv, read('input'))
      const centers = output('centers')
      if (!descriptors.rows) {
        centers.create(Number(k), 32, cv.CV_32F)
        return
      }
      const floatDescriptors = new cv.Mat()
      const labels = new cv.Mat()
      const criteria = new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER, 20, 1.0)
      try {
        descriptors.convertTo(floatDescriptors, cv.CV_32F)
        cv.kmeans(floatDescriptors, Number(k), labels, criteria, 3,
          (cv as unknown as { KMEANS_PP_CENTERS: number }).KMEANS_PP_CENTERS, centers)
      } finally {
        floatDescriptors.delete()
        labels.delete()
      }
    }),
    adapter('bow-histogram', (cv, read, output) => {
      const descriptors = readMat(cv, read('input'))
      const centers = readMat(cv, read('centers'))
      const histogram = output('histogram')
      histogram.create(centers.rows, 1, cv.CV_32F)
      histogram.data32F.fill(0)
      const assignments = output('assignments')
      assignments.create(descriptors.rows, 1, cv.CV_32S)
      assignments.data32S.fill(-1)
      if (!descriptors.rows) return
      const floatDescriptors = new cv.Mat()
      const matcher = new cv.BFMatcher(cv.NORM_L2, false)
      const matches = new cv.DMatchVector()
      try {
        descriptors.convertTo(floatDescriptors, cv.CV_32F)
        matcher.match(floatDescriptors, centers, matches)
        for (let i = 0; i < matches.size(); i++) {
          const index = (matches.get(i) as unknown as { trainIdx: number }).trainIdx
          const query = (matches.get(i) as unknown as { queryIdx: number }).queryIdx
          if (index >= 0) {
            assignments.data32S[query] = index
            histogram.data32F[index]++
          }
        }
      } finally {
        floatDescriptors.delete()
        matcher.delete()
        matches.delete()
      }
    }),
    adapter('angle-histogram', (cv, read, output) => {
      const images = new cv.MatVector()
      const mask = new cv.Mat()
      try {
        images.push_back(readMat(cv, read('input')))
        cv.calcHist(images, [0], mask, output('histogram'), [256], [0, 360])
      } finally {
        images.delete()
        mask.delete()
      }
    }),
    adapter('normalize-vector', (cv, read, output) => {
      cv.normalize(readMat(cv, read('input')), output('normalized'), 1, 0, cv.NORM_L1, cv.CV_32F)
    }),
    adapter('feature-fusion', (cv, read, output) => {
      const left = new cv.Mat()
      const right = new cv.Mat()
      const vector = new cv.MatVector()
      try {
        cv.transpose(readMat(cv, read('left')), left)
        cv.transpose(readMat(cv, read('right')), right)
        vector.push_back(left)
        vector.push_back(right)
        cv.hconcat(vector, output('fused'))
      } finally {
        left.delete()
        right.delete()
        vector.delete()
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

const EMPTY_PNG = new Blob(
  [Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII='), c => c.charCodeAt(0))],
  { type: 'image/png' },
)

export async function renderImagePreview(data: RuntimeValue, options?: Readonly<Record<string, unknown>>): Promise<PreviewValue> {
  const value = data.value
  const field = options?.pngField
  const encoded = value && typeof value === 'object'
    ? typeof field === 'string' ? (value as Record<string, unknown>)[field]
      : 'kind' in value && value.kind === 'png-base64' && 'base64' in value ? value.base64 : undefined
    : undefined
  const imageBlob = value instanceof Blob ? value
    : typeof encoded === 'string'
      ? new Blob([Uint8Array.from(atob(encoded), char => char.charCodeAt(0))], { type: 'image/png' })
      : undefined
  if (imageBlob) return { blob: imageBlob, schema: { type: 'encoded-image' }, metadata: { mediaType: imageBlob.type } }
  if (typeof field === 'string' || (value && typeof value === 'object' && ('skipped' in value || 'kind' in value))) {
    return { blob: EMPTY_PNG, schema: { type: 'encoded-image' }, metadata: { empty: true } }
  }
  const { cv } = await loadOpenCv()
  const mat = readMat(cv, data.value)
  const canvas = document.createElement('canvas')
  const integral = data.schema.layout === 'integral'
  const display = integral || ['float32', 'int16'].includes(data.schema.dtype ?? '') ? new cv.Mat() : undefined
  const magnitude = options?.sqrt ? new cv.Mat() : undefined
  const labels = data.schema.type === 'labels' ? new cv.Mat() : undefined
  const colored = data.schema.type === 'labels' ? new cv.Mat() : undefined
  const rgb = data.schema.type === 'labels' ? new cv.Mat() : undefined
  try {
    if (labels && colored && rgb) {
      cv.normalize(mat, labels, 0, 255, cv.NORM_MINMAX, cv.CV_8U)
      cv.applyColorMap(labels, colored, cv.COLORMAP_JET)
      cv.cvtColor(colored, rgb, cv.COLOR_BGR2RGB)
      cv.imshow(canvas, rgb)
    } else {
      if (magnitude) cv.sqrt(mat, magnitude)
      if (display) {
        if (integral) cv.normalize(mat, display, 0, 255, cv.NORM_MINMAX, cv.CV_8U)
        else cv.convertScaleAbs(magnitude ?? mat, display, Number(options?.scale ?? 1))
      }
      cv.imshow(canvas, display ?? mat)
    }
  } finally {
    magnitude?.delete()
    display?.delete()
    labels?.delete()
    colored?.delete()
    rgb?.delete()
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('无法生成节点预览，请重试')
  return { blob, schema: { type: 'encoded-image', dtype: 'uint8' }, metadata: { ...data.metadata, mediaType: 'image/png' } }
}
