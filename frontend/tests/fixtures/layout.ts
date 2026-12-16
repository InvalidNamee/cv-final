import type { Point } from '../../src/workspace/pipeline/elkLayout'

export function segmentHitsRect(a: Point, b: Point, box: { x: number; y: number; width: number; height: number }) {
  const minX = Math.min(a.x, b.x)
  const maxX = Math.max(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxY = Math.max(a.y, b.y)
  const pad = 2
  const left = box.x + pad
  const right = box.x + box.width - pad
  const top = box.y + pad
  const bottom = box.y + box.height - pad
  if (Math.abs(a.y - b.y) < 1) {
    return a.y > top && a.y < bottom && maxX > left && minX < right
  }
  return a.x > left && a.x < right && maxY > top && minY < bottom
}
