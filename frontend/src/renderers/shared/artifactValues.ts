import type { Mat } from '@techstark/opencv-js'
import type { RuntimeValue } from '../../core/execution/contracts'
import type { PixelPosition } from './artifactSelection'

export interface NumericMatrix {
  rows: number
  cols: number
  channels: number
  values: ArrayLike<number>
}

export function matrix(data?: RuntimeValue): NumericMatrix | undefined {
  if (!data || data.value instanceof Blob || !data.value || typeof data.value !== 'object' || !('rows' in data.value)) return
  const mat = data.value as Mat
  const values = data.schema.dtype === 'float64' ? mat.data64F : data.schema.dtype === 'float32' ? mat.data32F
    : data.schema.dtype === 'int32' ? mat.data32S : data.schema.dtype === 'int16' ? mat.data16S : mat.data
  const channels = typeof mat.channels === 'function' ? mat.channels() : 1
  return { rows: mat.rows, cols: mat.cols, channels, values }
}

export function pixelFromImage(event: MouseEvent, image: HTMLImageElement): PixelPosition | undefined {
  if (!image.naturalWidth || !image.naturalHeight) return
  const rect = image.getBoundingClientRect()
  const scale = Math.min(rect.width / image.naturalWidth, rect.height / image.naturalHeight)
  if (!scale) return
  const x = Math.floor((event.clientX - rect.left - (rect.width - image.naturalWidth * scale) / 2) / scale)
  const y = Math.floor((event.clientY - rect.top - (rect.height - image.naturalHeight * scale) / 2) / scale)
  if (x >= 0 && y >= 0 && x < image.naturalWidth && y < image.naturalHeight) return { x, y }
}

export function center(image: NumericMatrix, selected?: PixelPosition): PixelPosition {
  return {
    x: Math.max(0, Math.min(image.cols - 1, Math.trunc(selected?.x ?? image.cols / 2))),
    y: Math.max(0, Math.min(image.rows - 1, Math.trunc(selected?.y ?? image.rows / 2))),
  }
}

export function valueAt(image: NumericMatrix, x: number, y: number, channel = 0): number {
  return image.values[(y * image.cols + x) * image.channels + channel]
}

function coordinate(index: number, size: number, border: string) {
  if (border !== 'reflect101' || size === 1) return Math.max(0, Math.min(index, size - 1))
  const period = 2 * (size - 1)
  const folded = ((index % period) + period) % period
  return Math.min(folded, period - folded)
}

export function windowValues(image: NumericMatrix, point: PixelPosition, size: number, border = 'replicate') {
  const radius = Math.floor(size / 2)
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => {
    const requestedX = point.x - radius + col
    const requestedY = point.y - radius + row
    const x = coordinate(requestedX, image.cols, border)
    const y = coordinate(requestedY, image.rows, border)
    return { x, y, padded: x !== requestedX || y !== requestedY, value: valueAt(image, x, y) }
  }))
}

const fastOffsets = [
  [0, 3], [1, 3], [2, 2], [3, 1], [3, 0], [3, -1], [2, -2], [1, -3],
  [0, -3], [-1, -3], [-2, -2], [-3, -1], [-3, 0], [-3, 1], [-2, 2], [-1, 3],
]

export function fastRing(image: NumericMatrix, point: PixelPosition, threshold: number) {
  const base = valueAt(image, point.x, point.y)
  const samples = fastOffsets.map(([dx, dy]) => {
    const x = point.x + dx
    const y = point.y + dy
    const value = x >= 0 && y >= 0 && x < image.cols && y < image.rows ? valueAt(image, x, y) : undefined
    const state: 'outside' | 'bright' | 'dark' | 'neutral' = value === undefined ? 'outside' : value > base + threshold ? 'bright'
      : value < base - threshold ? 'dark' : 'neutral'
    return { x, y, value, state }
  })
  const match = new Set<number>()
  if (samples.every(sample => sample.state !== 'outside')) {
    samples.forEach((sample, start) => {
      if (sample.state !== 'bright' && sample.state !== 'dark') return
      const segment = Array.from({ length: 9 }, (_, i) => (start + i) % 16)
      if (segment.every(i => samples[i].state === sample.state)) segment.forEach(i => match.add(i))
    })
  }
  return samples.map((sample, i) => ({ ...sample, match: match.has(i) }))
}

export function pointList(points?: NumericMatrix) {
  return points ? Array.from({ length: points.rows }, (_, i) => ({
    x: valueAt(points, 0, i), y: valueAt(points, 1, i),
  })).filter(point => point.x >= 0) : []
}

export const numberText = (value: number | undefined) => value === undefined || !Number.isFinite(value) ? '—'
  : Number(value.toFixed(6)).toString()
