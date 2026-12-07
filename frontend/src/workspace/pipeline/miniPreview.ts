import type { RuntimeValue } from '../../core/execution/contracts'
import { matrix, pointList, valueAt } from '../../renderers/shared/artifactValues'
import type { PipelineIcon } from './pipelineIcons'

export type MiniPreviewModel =
  | { kind: 'hist'; bars: readonly number[] }
  | { kind: 'curve'; points: readonly { x: number; y: number }[] }
  | { kind: 'scatter'; points: readonly { x: number; y: number }[] }
  | { kind: 'heatmap'; rows: number; cols: number; cells: readonly { r: number; c: number; norm: number }[] }
  | { kind: 'labels'; mode: 'grid'; rows: number; cols: number; cells: readonly { r: number; c: number; group: number }[] }
  | { kind: 'labels'; mode: 'bars'; bars: readonly number[] }

export function buildMiniPreview(
  icon: PipelineIcon,
  artifact?: RuntimeValue,
  bounds?: { width: number; height: number },
): MiniPreviewModel | undefined {
  const mat = matrix(artifact)
  if (!mat || mat.rows <= 0 || mat.cols <= 0 || !mat.values?.length) return undefined

  if (icon === 'points') {
    const pts = pointList(mat)
    if (!pts.length) return undefined
    let maxX = 1
    let maxY = 1
    for (const p of pts) {
      if (p.x > maxX) maxX = p.x
      if (p.y > maxY) maxY = p.y
    }
    const w = bounds && bounds.width > 1 ? Math.max(bounds.width, maxX) : maxX
    const h = bounds && bounds.height > 1 ? Math.max(bounds.height, maxY) : maxY
    const limit = 120
    const step = Math.max(1, Math.ceil(pts.length / limit))
    const sampled: { x: number; y: number }[] = []
    for (let i = 0; i < pts.length; i += step) {
      sampled.push({
        x: Math.max(0.04, Math.min(0.96, pts[i].x / w)),
        y: Math.max(0.04, Math.min(0.96, pts[i].y / h)),
      })
    }
    return { kind: 'scatter', points: sampled }
  }

  if (icon === 'hist') {
    const len = mat.values.length
    const bins = Math.min(32, len)
    const bars: number[] = []
    let maxVal = 0
    for (let b = 0; b < bins; b++) {
      const start = Math.floor((b * len) / bins)
      const end = Math.max(start + 1, Math.floor(((b + 1) * len) / bins))
      let peak = 0
      for (let i = start; i < end; i++) {
        const v = Number(mat.values[i]) || 0
        if (v > peak) peak = v
      }
      bars.push(peak)
      if (peak > maxVal) maxVal = peak
    }
    const denom = maxVal > 0 ? maxVal : 1
    return { kind: 'hist', bars: bars.map(v => Math.max(0, Math.min(1, v / denom))) }
  }

  if (icon === 'curve') {
    const len = mat.values.length
    if (len < 2) return undefined
    const count = Math.min(48, len)
    const raw: number[] = []
    let minVal = Infinity
    let maxVal = -Infinity
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (len - 1))
      const v = Number(mat.values[idx]) || 0
      raw.push(v)
      if (v < minVal) minVal = v
      if (v > maxVal) maxVal = v
    }
    const span = maxVal > minVal ? maxVal - minVal : 1
    return {
      kind: 'curve',
      points: raw.map((v, i) => ({
        x: i / (count - 1),
        y: maxVal > minVal ? (v - minVal) / span : 0.5,
      })),
    }
  }

  if (icon === 'conv' || icon === 'grid') {
    const sr = Math.min(12, mat.rows)
    const sc = Math.min(12, mat.cols)
    const raw: { r: number; c: number; val: number }[] = []
    let maxAbs = 0
    for (let r = 0; r < sr; r++) {
      const srcR = sr === 1 ? 0 : Math.floor((r / sr) * mat.rows)
      for (let c = 0; c < sc; c++) {
        const srcC = sc === 1 ? 0 : Math.floor((c / sc) * mat.cols)
        const val = Number(valueAt(mat, srcC, srcR)) || 0
        raw.push({ r, c, val })
        const abs = Math.abs(val)
        if (abs > maxAbs) maxAbs = abs
      }
    }
    const denom = maxAbs > 1e-8 ? maxAbs : 1
    return {
      kind: 'heatmap',
      rows: sr,
      cols: sc,
      cells: raw.map(item => ({ r: item.r, c: item.c, norm: item.val / denom })),
    }
  }

  if (icon === 'labels') {
    if (mat.rows > 1 && mat.cols > 1) {
      const sr = Math.min(12, mat.rows)
      const sc = Math.min(12, mat.cols)
      const cells: { r: number; c: number; group: number }[] = []
      for (let r = 0; r < sr; r++) {
        const srcR = Math.floor((r / sr) * mat.rows)
        for (let c = 0; c < sc; c++) {
          const srcC = Math.floor((c / sc) * mat.cols)
          const label = Math.trunc(Number(valueAt(mat, srcC, srcR)) || 0)
          cells.push({ r, c, group: label <= 0 ? -1 : label % 6 })
        }
      }
      return { kind: 'labels', mode: 'grid', rows: sr, cols: sc, cells }
    }
    const counts = new Map<number, number>()
    for (let i = 0; i < mat.values.length; i++) {
      const key = Math.trunc(Number(mat.values[i]) || 0)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const freqs = [...counts.entries()].sort((a, b) => a[0] - b[0]).slice(0, 16).map(([, count]) => count)
    if (!freqs.length) return undefined
    const maxCount = Math.max(...freqs, 1)
    return { kind: 'labels', mode: 'bars', bars: freqs.map(v => v / maxCount) }
  }

  return undefined
}
