import type { RuntimeValue } from '../../core/execution/contracts'
import { matrix, pointList, valueAt } from '../../renderers/shared/artifactValues'
import type { PipelineIcon } from './pipelineIcons'

export type MiniPreviewModel =
  | { kind: 'hist'; bars: readonly number[]; thresholdPos?: number; colors?: readonly string[] }
  | { kind: 'curve'; points: readonly { x: number; y: number }[]; markerPos?: number }
  | { kind: 'scatter'; points: readonly { x: number; y: number }[] }
  | { kind: 'heatmap'; rows: number; cols: number; cells: readonly { r: number; c: number; norm: number }[] }
  | { kind: 'labels'; mode: 'grid'; rows: number; cols: number; cells: readonly { r: number; c: number; group: number }[] }
  | { kind: 'labels'; mode: 'bars'; bars: readonly number[] }
  | { kind: 'ranked-bars'; items: readonly { label: string; value: number; color?: string }[]; caption?: string }
  | { kind: 'status'; tone: 'empty' | 'skipped'; title: string; icon?: PipelineIcon }

const CHANNEL_PALETTE = ['#255c99', '#0f766e', '#c27803', '#7b4ca0', '#be123c'] as const

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function emptyStatus(icon?: PipelineIcon, title = '有效空结果'): MiniPreviewModel {
  return { kind: 'status', tone: 'empty', title, icon }
}

function downsampleBars(
  values: ArrayLike<number>,
  maxBins = 32,
  sourceColors?: readonly string[],
): { bars: number[]; colors?: string[] } {
  const len = values.length
  const bins = Math.min(maxBins, len)
  const raw: number[] = []
  const colors: string[] | undefined = sourceColors ? [] : undefined
  let maxVal = 0
  for (let b = 0; b < bins; b++) {
    const start = Math.floor((b * len) / bins)
    const end = Math.max(start + 1, Math.floor(((b + 1) * len) / bins))
    let peak = 0
    for (let i = start; i < end; i++) {
      const v = Math.max(0, Number(values[i]) || 0)
      if (v > peak) peak = v
    }
    raw.push(peak)
    if (peak > maxVal) maxVal = peak
    if (colors && sourceColors) {
      const mid = Math.floor((start + end - 1) / 2)
      colors.push(sourceColors[mid] ?? CHANNEL_PALETTE[0])
    }
  }
  const denom = maxVal > 0 ? maxVal : 1
  return {
    bars: raw.map(v => clamp01(v / denom)),
    ...(colors ? { colors } : {}),
  }
}

function rgbColor(rgb?: readonly number[]): string | undefined {
  if (!Array.isArray(rgb) || rgb.length < 3) return undefined
  const [r, g, b] = rgb.map(v => Math.max(0, Math.min(255, Math.round(Number(v) || 0))))
  // Pascal VOC background (0, 0, 0) renders too dark on a small bar; use slate gray for clarity.
  if (r === 0 && g === 0 && b === 0) return '#64748b'
  return `rgb(${r}, ${g}, ${b})`
}

function matrixHeatmap(rows: number, cols: number, readCell: (r: number, c: number) => number): MiniPreviewModel {
  const sr = Math.min(12, rows)
  const sc = Math.min(12, cols)
  const raw: { r: number; c: number; val: number }[] = []
  let maxAbs = 0
  for (let r = 0; r < sr; r++) {
    const srcR = sr === 1 ? 0 : Math.floor((r / sr) * rows)
    for (let c = 0; c < sc; c++) {
      const srcC = sc === 1 ? 0 : Math.floor((c / sc) * cols)
      const val = Number(readCell(srcR, srcC)) || 0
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

function featureSummaryBars(summary: Record<string, unknown>): MiniPreviewModel {
  const active = clamp01(Number(summary.activeRatio) || 0)
  const mean = Math.abs(Number(summary.mean) || 0)
  const std = Math.abs(Number(summary.std) || 0)
  const max = Math.abs(Number(summary.max) || 0)
  const scale = Math.max(mean, std, max, 1e-6)
  return {
    kind: 'ranked-bars',
    items: [
      { label: '激活率', value: active, color: '#0f766e' },
      { label: '均值', value: clamp01(mean / scale), color: '#255c99' },
      { label: '标准差', value: clamp01(std / scale), color: '#7b4ca0' },
      { label: '峰值', value: clamp01(max / scale), color: '#c27803' },
    ],
  }
}

function channelStatsBars(stats: Record<string, Record<string, number>>): MiniPreviewModel | undefined {
  const channels = [
    { key: 'R', color: '#dc2626' },
    { key: 'G', color: '#16a34a' },
    { key: 'B', color: '#2563eb' },
  ] as const
  const items: { label: string; value: number; color: string }[] = []
  let maxVal = 0
  for (const ch of channels) {
    const val = Math.abs(Number(stats[ch.key]?.mean ?? stats[ch.key]?.max) || 0)
    if (val > maxVal) maxVal = val
  }
  const denom = maxVal > 1e-6 ? maxVal : 1
  for (const ch of channels) {
    const entry = stats[ch.key]
    if (!entry) continue
    items.push({
      label: ch.key + ' 通道',
      value: Math.max(0.08, clamp01(Math.abs(Number(entry.mean) || 0) / denom)),
      color: ch.color,
    })
  }
  return items.length ? { kind: 'ranked-bars', items } : undefined
}

function buildMatPreview(
  icon: PipelineIcon,
  artifact: RuntimeValue,
  bounds?: { width: number; height: number },
): MiniPreviewModel | undefined {
  const mat = matrix(artifact)
  if (!mat) return undefined
  if (mat.rows <= 0 || mat.cols <= 0 || !mat.values?.length) {
    return emptyStatus(icon)
  }

  if (icon === 'points') {
    const pts = pointList(mat)
    if (!pts.length) return emptyStatus(icon)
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
    return { kind: 'hist', bars: downsampleBars(mat.values, 32).bars }
  }

  if (icon === 'curve') {
    const len = mat.values.length
    if (len < 2) return emptyStatus(icon)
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
    if (!freqs.length) return emptyStatus(icon)
    const maxCount = Math.max(...freqs, 1)
    return { kind: 'labels', mode: 'bars', bars: freqs.map(v => v / maxCount) }
  }

  return matrixHeatmap(mat.rows, mat.cols, (r, c) => valueAt(mat, c, r))
}

function buildBackendPreview(icon: PipelineIcon, artifact: RuntimeValue): MiniPreviewModel | undefined {
  const raw = artifact.value as Record<string, unknown>
  const schemaType = artifact.schema.type

  if (schemaType === 'classification-traditional-hist') {
    const histograms = raw.histograms as Record<string, number[]> | undefined
    const entries = histograms ? Object.entries(histograms).filter(([, arr]) => Array.isArray(arr) && arr.length > 0) : []
    if (!entries.length) return emptyStatus(icon)
    const merged: number[] = []
    const colors: string[] = []
    entries.forEach(([, arr], chIdx) => {
      const color = CHANNEL_PALETTE[chIdx % CHANNEL_PALETTE.length]
      for (const v of arr) {
        merged.push(Number(v) || 0)
        colors.push(color)
      }
    })
    const sampled = downsampleBars(merged, 32, entries.length > 1 ? colors : undefined)
    return { kind: 'hist', ...sampled }
  }

  if (schemaType === 'classification-global-feature') {
    const bins = raw.activationBins
    if (Array.isArray(bins) && bins.length > 0) {
      return { kind: 'hist', bars: downsampleBars(bins.map(Number), 24).bars }
    }
    const active = clamp01(Number(raw.activeRatio) || 0)
    const l2Norm = Math.abs(Number(raw.l2Norm) || 0)
    const mean = Math.abs(Number(raw.mean) || 0)
    const std = Math.abs(Number(raw.std) || 0)
    const scale = Math.max(l2Norm, mean, std, 1e-6)
    return {
      kind: 'ranked-bars',
      items: [
        { label: '激活率', value: active, color: '#0f766e' },
        { label: 'L2 范数', value: clamp01(l2Norm / scale), color: '#255c99' },
        { label: '均值', value: clamp01(mean / scale), color: '#7b4ca0' },
        { label: '标准差', value: clamp01(std / scale), color: '#c27803' },
      ],
    }
  }

  if (schemaType === 'classification-predictions' || schemaType === 'classification-traditional-decision') {
    const preds = raw.predictions as Array<{ label?: string; labelZh?: string; score?: number }> | undefined
    if (Array.isArray(preds) && preds.length > 0) {
      return {
        kind: 'ranked-bars',
        items: preds.slice(0, 4).map((p, idx) => ({
          label: String(p.labelZh || p.label || `类 ${idx + 1}`),
          value: clamp01(Number(p.score) || 0),
          color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
        })),
      }
    }
    return emptyStatus(icon)
  }

  if (schemaType === 'classification-preprocess') {
    const stats = (raw.normalizedStats ?? raw.rawStats) as Record<string, Record<string, number>> | undefined
    if (stats) return channelStatsBars(stats)
  }

  if (schemaType === 'classification-feature-map') {
    const summary = raw.activationSummary as Record<string, unknown> | undefined
    if (summary) return featureSummaryBars(summary)
  }

  if (schemaType === 'detection-artifact') {
    const kind = raw.kind
    if (kind === 'scores') {
      const hist = raw.histogram as { edges?: number[]; counts?: number[] } | undefined
      const counts = hist?.counts
      if (Array.isArray(counts) && counts.length > 0) {
        const edges = hist?.edges
        const threshold = typeof raw.threshold === 'number' ? raw.threshold : undefined
        const thresholdPos = threshold !== undefined && Array.isArray(edges) && edges.length >= 2 && edges[edges.length - 1] > edges[0]
          ? clamp01((threshold - edges[0]) / (edges[edges.length - 1] - edges[0]))
          : undefined
        return { kind: 'hist', bars: downsampleBars(counts, 24).bars, thresholdPos }
      }
      return emptyStatus(icon)
    }
    if (kind === 'classification') {
      const top = raw.topScores as Array<{ label?: string; labelZh?: string; score?: number }> | undefined
      if (Array.isArray(top) && top.length > 0) {
        return {
          kind: 'ranked-bars',
          items: top.slice(0, 4).map((t, idx) => ({
            label: String(t.labelZh || t.label || `目标 ${idx + 1}`),
            value: clamp01(Number(t.score) || 0),
            color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
          })),
        }
      }
      return emptyStatus(icon, '无过阈值类别')
    }
    if (kind === 'regression') {
      const sample = raw.sample as number[][] | undefined
      if (Array.isArray(sample) && sample.length > 0 && Array.isArray(sample[0]) && sample[0].length > 0) {
        return matrixHeatmap(sample.length, sample[0].length, (r, c) => sample[r]?.[c] ?? 0)
      }
      const stats = raw.stats as { meanAbs?: number; maxAbs?: number } | undefined
      if (stats) {
        const maxAbs = Math.max(Number(stats.maxAbs) || 0, Number(stats.meanAbs) || 0, 1e-6)
        return {
          kind: 'ranked-bars',
          items: [
            { label: '均偏移', value: clamp01((Number(stats.meanAbs) || 0) / maxAbs), color: '#255c99' },
            { label: '最大偏移', value: clamp01((Number(stats.maxAbs) || 0) / maxAbs), color: '#c27803' },
          ],
        }
      }
      return emptyStatus(icon)
    }
    if (kind === 'heads') {
      const scales = raw.scales as Array<{ id: string; maxScore: number; aboveThreshold: number }> | undefined
      if (Array.isArray(scales) && scales.length > 0) {
        const maxAbove = Math.max(...scales.map(s => Number(s.aboveThreshold) || 0), 1)
        return {
          kind: 'ranked-bars',
          items: scales.slice(0, 4).map((s, idx) => ({
            label: `${s.id} (${s.aboveThreshold})`,
            value: Math.max(clamp01(Number(s.maxScore) || 0), clamp01((Number(s.aboveThreshold) || 0) / maxAbove) * 0.4),
            color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
          })),
        }
      }
      return emptyStatus(icon)
    }
    if (kind === 'merge') {
      const kValues = Array.isArray(raw.kValues) ? raw.kValues as number[] : []
      const total = Number(raw.candidateTotal) || 0
      const caption = `${total} 候选`
      if (kValues.length > 0) {
        const maxK = Math.max(...kValues.map(k => Number(k) || 0), 1)
        return {
          kind: 'ranked-bars',
          caption,
          items: kValues.slice(0, 4).map((k, idx) => ({
            label: `k=${k}`,
            value: clamp01((Number(k) || 0) / maxK),
            color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
          })),
        }
      }
      return { kind: 'ranked-bars', items: [{ label: String(raw.strategy ?? '策略'), value: total > 0 ? 1 : 0.1 }], caption }
    }
    if (kind === 'preprocess') {
      const stats = raw.channelStats as Record<string, Record<string, number>> | undefined
      if (stats) return channelStatsBars(stats)
      if (Array.isArray(raw.inputShape)) {
        return {
          kind: 'ranked-bars',
          items: [{ label: raw.inputShape.join('×'), value: clamp01(Number(raw.scale) || 0.7), color: '#255c99' }],
        }
      }
    }
    if (kind === 'hog' && Array.isArray(raw.histogram) && raw.histogram.length > 0) {
      return { kind: 'hist', bars: downsampleBars(raw.histogram as number[], 18).bars }
    }
    if (kind === 'features') {
      const items = raw.items as Array<{ activationSummary?: Record<string, unknown> }> | undefined
      if (items?.[0]?.activationSummary) return featureSummaryBars(items[0].activationSummary)
    }
    if (kind === 'roi') {
      const summary = (raw.summary as { activationSummary?: Record<string, unknown> } | undefined)?.activationSummary
      if (summary) return featureSummaryBars(summary)
    }
    if (kind === 'rpn' && Array.isArray(raw.topObjectness) && raw.topObjectness.length > 0) {
      return { kind: 'hist', bars: downsampleBars(raw.topObjectness as number[], 16).bars }
    }
    if (kind === 'pyramid') {
      const levels = raw.levels as Array<{ windows?: number }> | undefined
      if (Array.isArray(levels) && levels.length > 0) {
        return { kind: 'hist', bars: downsampleBars(levels.map(l => Number(l.windows) || 0), 16).bars }
      }
      return emptyStatus(icon)
    }
    if (kind === 'windows') {
      const total = Number(raw.total) || 0
      return total > 0
        ? { kind: 'ranked-bars', items: [{ label: '候选窗', value: clamp01((Number(raw.candidates) || 0) / total) }], caption: `${total} 滑窗` }
        : emptyStatus(icon)
    }
    if (kind === 'nms') {
      const before = Math.max(Number(raw.before) || 0, 1)
      const after = Number(raw.after) || 0
      return {
        kind: 'ranked-bars',
        items: [
          { label: `前 ${raw.before ?? 0}`, value: 1, color: '#64748b' },
          { label: `后 ${after}`, value: clamp01(after / before), color: '#198754' },
        ],
      }
    }
  }

  if (schemaType === 'detection-output') {
    if (raw.empty) return emptyStatus(icon, '未检出')
    const detections = raw.detections as Array<{ labelZh?: string; label?: string; score?: number }> | undefined
    if (Array.isArray(detections) && detections.length > 0) {
      return {
        kind: 'ranked-bars',
        items: detections.slice(0, 4).map((d, idx) => ({
          label: String(d.labelZh || d.label || `框 ${idx + 1}`),
          value: clamp01(Number(d.score) || 0),
          color: CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
        })),
      }
    }
    const candidates = raw.candidates as { total?: number; shown?: number } | undefined
    if (candidates?.total) {
      return {
        kind: 'ranked-bars',
        items: [{ label: `Top ${candidates.shown ?? 0}`, value: clamp01((candidates.shown ?? 0) / candidates.total), color: '#255c99' }],
        caption: `共 ${candidates.total} 框`,
      }
    }
    return emptyStatus(icon, '未检出')
  }

  if (schemaType === 'segmentation-artifact') {
    const kind = raw.kind
    if (kind === 'source') {
      const threshold = typeof raw.threshold === 'number' ? raw.threshold : undefined
      if (raw.mode === 'otsu' && Array.isArray(raw.candidates) && raw.candidates.length >= 2) {
        const list = raw.candidates as Array<{ threshold: number; variance: number }>
        let minV = Infinity
        let maxV = -Infinity
        for (const item of list) {
          const v = Number(item.variance) || 0
          if (v < minV) minV = v
          if (v > maxV) maxV = v
        }
        const span = maxV > minV ? maxV - minV : 1
        return {
          kind: 'curve',
          points: list.map(item => ({
            x: clamp01((Number(item.threshold) || 0) / 255),
            y: maxV > minV ? clamp01(((Number(item.variance) || 0) - minV) / span) : 0.5,
          })),
          markerPos: threshold !== undefined ? clamp01(threshold / 255) : undefined,
        }
      }
      const counts = (raw.histogram as { counts?: number[] } | undefined)?.counts
      if (Array.isArray(counts) && counts.length > 0) {
        return {
          kind: 'hist',
          bars: downsampleBars(counts, 32).bars,
          thresholdPos: threshold !== undefined ? clamp01(threshold / 255) : undefined,
        }
      }
      if (threshold !== undefined) {
        return { kind: 'ranked-bars', items: [{ label: `阈值 ${threshold}`, value: clamp01(threshold / 255), color: '#255c99' }] }
      }
    }
    if (kind === 'logits') {
      const top = raw.topClasses as Array<{ label?: string; labelZh?: string; score?: number; color?: number[] }> | undefined
      if (Array.isArray(top) && top.length > 0) {
        return {
          kind: 'ranked-bars',
          items: top.slice(0, 4).map((c, idx) => ({
            label: String(c.labelZh || c.label || `类 ${idx}`),
            value: clamp01(Number(c.score) || 0),
            color: rgbColor(c.color) ?? CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
          })),
        }
      }
      return emptyStatus(icon)
    }
    if (kind === 'samples') {
      const pts = (raw.scatter as { points?: Array<{ x: number; y: number }> } | undefined)?.points
      if (Array.isArray(pts) && pts.length > 0) {
        return {
          kind: 'scatter',
          points: pts.slice(0, 120).map(p => ({ x: clamp01(p.x), y: clamp01(p.y) })),
        }
      }
    }
    if (kind === 'clusters') {
      const centers = raw.centers as Array<{ index: number; share: number; displayColor?: number[]; color?: number[] }> | undefined
      if (Array.isArray(centers) && centers.length > 0) {
        return {
          kind: 'ranked-bars',
          items: centers.slice(0, 4).map((c, idx) => ({
            label: `簇 ${c.index}`,
            value: clamp01(Number(c.share) || 0),
            color: rgbColor(c.displayColor ?? c.color) ?? CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
          })),
        }
      }
    }
    if (kind === 'features') {
      const items = raw.items as Array<{ activationSummary?: Record<string, unknown> }> | undefined
      if (items?.[0]?.activationSummary) return featureSummaryBars(items[0].activationSummary)
    }
    if (typeof raw.activationSummary === 'object' && raw.activationSummary !== null) {
      return featureSummaryBars(raw.activationSummary as Record<string, unknown>)
    }
    if (typeof raw.foregroundShare === 'number') {
      return {
        kind: 'ranked-bars',
        items: [
          { label: '前景', value: clamp01(raw.foregroundShare), color: '#e65a46' },
          { label: '背景', value: clamp01(1 - raw.foregroundShare), color: '#64748b' },
        ],
      }
    }
    if (raw.histogram && typeof raw.histogram === 'object') {
      const counts = (raw.histogram as { counts?: number[] }).counts
      if (Array.isArray(counts) && counts.length > 0) return { kind: 'hist', bars: downsampleBars(counts, 32).bars }
    }
    if (raw.stats && typeof raw.stats === 'object') {
      return featureSummaryBars(raw.stats as Record<string, unknown>)
    }
  }

  if (schemaType === 'segmentation-output') {
    if (raw.allBackground) return emptyStatus(icon, '全背景')
    const classes = raw.classes as Array<{ index: number; label?: string; labelZh?: string; share?: number; color?: number[] }> | undefined
    if (Array.isArray(classes) && classes.length > 0) {
      const nonZero = classes.filter(c => (c.share ?? 0) > 0)
      if (!nonZero.length) return emptyStatus(icon, '全背景')
      return {
        kind: 'ranked-bars',
        items: nonZero.slice(0, 4).map((c, idx) => ({
          label: String(c.labelZh || c.label || `类 ${c.index}`),
          value: clamp01(Number(c.share) || 0),
          color: rgbColor(c.color) ?? CHANNEL_PALETTE[idx % CHANNEL_PALETTE.length],
        })),
      }
    }
  }

  if (schemaType === 'matching-summary') {
    const rawCount = Math.max(Number(raw.rawMatchCount) || 0, 1)
    const goodCount = Number(raw.goodMatchCount) || 0
    const inlierCount = Number(raw.inlierCount) || 0
    const ratio = clamp01(Number(raw.inlierRatio) || 0)
    return {
      kind: 'ranked-bars',
      caption: `内点 ${(ratio * 100).toFixed(0)}%`,
      items: [
        { label: `粗匹配 ${raw.rawMatchCount ?? 0}`, value: 1, color: '#64748b' },
        { label: `比率选 ${goodCount}`, value: clamp01(goodCount / rawCount), color: '#255c99' },
        { label: `内点 ${inlierCount}`, value: clamp01(inlierCount / rawCount), color: '#198754' },
      ],
    }
  }

  if (schemaType === 'sift-artifact') {
    const previewRows = (raw.descriptorsPreview as { rows?: number[][] } | undefined)?.rows
    if (Array.isArray(previewRows) && previewRows.length > 0 && Array.isArray(previewRows[0]) && previewRows[0].length > 0) {
      return matrixHeatmap(previewRows.length, previewRows[0].length, (r, c) => previewRows[r]?.[c] ?? 0)
    }
    const keypoints = raw.keypoints as Array<{ x: number; y: number }> | undefined
    if (Array.isArray(keypoints) && keypoints.length > 0) {
      let maxX = 1
      let maxY = 1
      for (const kp of keypoints) {
        if (kp.x > maxX) maxX = kp.x
        if (kp.y > maxY) maxY = kp.y
      }
      return {
        kind: 'scatter',
        points: keypoints.slice(0, 120).map(kp => ({
          x: Math.max(0.04, Math.min(0.96, kp.x / maxX)),
          y: Math.max(0.04, Math.min(0.96, kp.y / maxY)),
        })),
      }
    }
    if (typeof raw.nOctaveLayers === 'number') {
      return {
        kind: 'ranked-bars',
        items: [
          { label: `${raw.nOctaveLayers} 层/组`, value: clamp01(raw.nOctaveLayers / 6), color: '#255c99' },
          { label: `σ=${raw.sigma ?? 1.6}`, value: clamp01((Number(raw.sigma) || 1.6) / 3), color: '#0f766e' },
        ],
      }
    }
    return emptyStatus(icon)
  }

  return undefined
}

export function buildMiniPreview(
  icon: PipelineIcon,
  artifact?: RuntimeValue,
  bounds?: { width: number; height: number },
): MiniPreviewModel | undefined {
  if (!artifact) return undefined

  const matModel = buildMatPreview(icon, artifact, bounds)
  if (matModel) return matModel

  const value = artifact.value
  if (!value || value instanceof Blob || typeof value !== 'object') return undefined
  if ('skipped' in value && (value as { skipped?: boolean }).skipped) {
    return { kind: 'status', tone: 'skipped', title: '已跳过', icon }
  }

  return buildBackendPreview(icon, artifact)
}
