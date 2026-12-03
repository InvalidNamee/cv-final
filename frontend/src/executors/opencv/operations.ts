import type { Mat } from '@techstark/opencv-js'
import type { ExecutorRegistration, OperationCall, RuntimeValue } from '../../core/execution/contracts'
import type { PreviewValue } from '../../core/data/store'
import { openCvOperations } from '../../operations/opencv/definitions'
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
type Compute = (cv: OpenCv, input: unknown, output: Outputs, params: OperationCall['parameters']) => void | Promise<void>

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
        await compute(cv, call.read(call.inputs.input).value, output, call.parameters)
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

export const openCvExecutor: ExecutorRegistration = {
  ...OPENCV_ENVIRONMENT,
  implementations: [
    adapter('grayscale', async (cv, input, output) => {
      const rgba = await readRgba(cv, input)
      try {
        cv.cvtColor(rgba, output('gray'), cv.COLOR_RGBA2GRAY)
      } finally {
        rgba.delete()
      }
    }),
    adapter('gaussian', (cv, input, output, { kernel }) => {
      const size = Number(kernel)
      cv.GaussianBlur(readMat(cv, input), output('smooth'), new cv.Size(size, size), 0)
    }),
    adapter('sobel', (cv, input, output) => {
      const mat = readMat(cv, input)
      const gx = output('gradient-x')
      const gy = output('gradient-y')
      cv.Sobel(mat, gx, cv.CV_32F, 1, 0)
      cv.Sobel(mat, gy, cv.CV_32F, 0, 1)
      cv.cartToPolar(gx, gy, output('magnitude'), output('angle'), true)
    }),
    adapter('canny', (cv, input, output, { low, high, aperture, l2 }) => {
      cv.Canny(readMat(cv, input), output('edges'), Number(low), Number(high), Number(aperture), Boolean(l2))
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
  const display = data.schema.dtype === 'float32' ? new cv.Mat() : undefined
  try {
    if (display) cv.convertScaleAbs(mat, display, Number(options?.scale ?? 1))
    cv.imshow(canvas, display ?? mat)
  } finally {
    display?.delete()
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('无法生成节点预览，请重试')
  return { blob, schema: { type: 'encoded-image', dtype: 'uint8' }, metadata: { ...data.metadata, mediaType: 'image/png' } }
}
