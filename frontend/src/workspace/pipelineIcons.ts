import type { DataNode } from '../core/schema/pipeline'

export type PipelineIcon = 'conv' | 'hist' | 'curve' | 'points' | 'grid' | 'labels' | 'image' | 'data'
export const pipelineIconPaths: Readonly<Record<PipelineIcon, string>> = {
  conv: 'M4 4h16v16H4z M4 9h16 M4 15h16 M9 4v16 M15 4v16 M9 9h6v6H9z',
  hist: 'M3 20h18 M5 20V12h3v8 M11 20V5h3v15 M17 20V9h3v11',
  curve: 'M3 3v17h18 M5 16l5-7 4 3 6-8',
  points: 'M3 3v18h18 M7 14h.01 M11 8h.01 M17 13h.01 M19 5h.01 M10 18h.01',
  grid: 'M3 4h18v16H3z M3 9h18 M3 14h18 M9 4v16 M15 4v16',
  labels: 'M4 4h16v16H4z M4 9h16 M10 4v16 M13 13h4 M13 17h4 M6 13h1 M6 17h1',
  image: 'M3 4h18v16H3z M3 16l6-6 5 5 3-3 4 4 M15 8h.01',
  data: 'M12 3l9 5v9l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v9',
}

export function pipelineIcon(node: DataNode): PipelineIcon {
  const { type, layout = '' } = node.schema
  const override = node.renderers.map(renderer => renderer.options?.summaryIcon)
    .find(value => typeof value === 'string' && Object.hasOwn(pipelineIconPaths, value))
  if (override) return override as PipelineIcon
  if (type === 'kernel' || layout === 'weights' || layout === 'signed-response') return 'conv'
  if (type === 'series' && ['frequency', 'bow-histogram'].includes(layout)) return 'hist'
  if (type === 'series' && /cumulative|ratio|lookup|scaled|mapping/.test(layout)) return 'curve'
  if (type === 'keypoints') return 'points'
  if (type === 'labels' || /label|assign|components/.test(layout)) return 'labels'
  if (type === 'descriptor' || type === 'matrix' || type === 'series') return 'grid'
  if (type === 'image' || type === 'gradient') return 'image'
  return 'data'
}
