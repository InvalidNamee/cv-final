import { encodeBlob, type StoredArtifact } from '../../core/data/artifacts'
import type { RuntimeValue } from '../../core/execution/contracts'
import { loadOpenCv } from './runtime'

export async function encodeExperimentArtifact(data: RuntimeValue): Promise<StoredArtifact> {
  const blob = encodeBlob(data)
  if (blob) return blob
  const { cv } = await loadOpenCv()
  if (!(data.value instanceof cv.Mat)) throw new Error('无法保存该节点的数据')
  const matrix = data.value
  return {
    kind: 'opencv-mat', rows: matrix.rows, cols: matrix.cols, type: matrix.type(),
    bytes: new Uint8Array(matrix.data), schema: data.schema, metadata: data.metadata,
  }
}

export async function decodeExperimentArtifact(artifact: StoredArtifact): Promise<RuntimeValue> {
  const { schema, metadata } = artifact
  if (artifact.kind === 'blob' && artifact.blob instanceof Blob) return { value: artifact.blob, schema, metadata }
  if (artifact.kind !== 'opencv-mat') throw new Error('无法恢复该节点的数据')
  const { rows, cols, type, bytes } = artifact
  const { cv } = await loadOpenCv()
  const pixelSize = schema.dtype === 'float64' && type === cv.CV_64F ? 8
    : schema.dtype === 'int32' && type === cv.CV_32S ? 4
    : schema.dtype === 'float32' && type === cv.CV_32F ? 4
    : schema.dtype === 'int16' && type === cv.CV_16S ? 2
    : schema.dtype === 'uint8' && schema.layout === 'RGB' && type === cv.CV_8UC3 ? 3
    : schema.dtype === 'uint8' && type === cv.CV_8U ? 1 : 0
  if (!pixelSize || !Number.isSafeInteger(rows) || !Number.isSafeInteger(cols)
      || rows < 1 || cols < 1 || !(bytes instanceof Uint8Array) || bytes.length !== rows * cols * pixelSize) {
    throw new Error('已保存的图像数据不完整')
  }
  const value = new cv.Mat(rows, cols, type)
  try {
    value.data.set(bytes)
    return { value, schema, metadata, dispose: () => value.delete() }
  } catch (cause) {
    value.delete()
    throw cause
  }
}

export const openCvArtifactCodec = { encode: encodeExperimentArtifact, decode: decodeExperimentArtifact }
