import type { ProjectedStage } from '../../core/pipeline/projection'
import type { DataNode, NodeVisualRole, OperationNode, OperationVisualRole } from '../../core/schema/pipeline'
import { pipelineIcon, type PipelineIcon } from './pipelineIcons'

export type GeometryKind =
  | 'tensor'
  | 'image-slab'
  | 'kernel-plate'
  | 'hist-bars'
  | 'points-plane'
  | 'prism'
  | 'op-sphere'
  | 'op-badge'
  | 'compressed-stage'

export interface VisualStyle {
  role: NodeVisualRole | OperationVisualRole
  fill: string
  stripe?: string
  border: string
  geometryKind: GeometryKind
}

export interface NodeBoxMetrics {
  /** 3D bounding size: boxWidth along X, boxHeight along Y, boxDepth along Z. */
  boxWidth: number
  boxHeight: number
  boxDepth: number
  /** 2D bounding size used by ELK layout (includes 3D projection headroom + caption). */
  layoutWidth: number
  layoutHeight: number
  style: VisualStyle
  shape?: readonly [number, number, number]
  shapeLabel?: string
  spatial: boolean
  icon?: PipelineIcon
}

export interface CompressedStageSlice {
  id: string
  label: string
  role: NodeVisualRole
  fill: string
  stripe?: string
  border: string
  thickness: number
  height: number
  depth: number
}

export interface CompressedStageMetrics {
  slices: readonly CompressedStageSlice[]
  boxWidth: number
  boxHeight: number
  boxDepth: number
  layoutWidth: number
  layoutHeight: number
  dimLabel: string
}

/** Projected width of a unit Z edge on the default +X facing camera. */
export const RIGHT_FACE_SCREEN_SCALE = 0.64
export const RIGHT_FACE_SHEAR = 0.12
export const DEFAULT_SCREEN_SCALE_X = Math.sqrt(1 - RIGHT_FACE_SCREEN_SCALE ** 2)

function slabWidth(faceWidth: number) {
  // 8px 厚的层板与两侧描边间隙，换算为 ELK 世界坐标。
  return Math.max(92, 8 + Math.ceil((faceWidth + 8) / DEFAULT_SCREEN_SCALE_X))
}

// 预留斜切面下沿和选中描边，WebGL 与降级图共用同一文字起点。
export function bodyHalfHeight(metrics: NodeBoxMetrics) {
  const shear = metrics.spatial ? Math.max(metrics.boxDepth, metrics.boxWidth / RIGHT_FACE_SCREEN_SCALE) * RIGHT_FACE_SHEAR : 0
  return Math.ceil((metrics.boxHeight + shear) / 2) + 5
}

export function captionHeight(label: string, width: number, shape?: string) {
  // 按最窄的默认投影估计行数。名称最多两行，状态和维度允许分行。
  const available = width * DEFAULT_SCREEN_SCALE_X - 12
  const lines = label.length * 11 > available ? 2 : 1
  const statusLines = shape && 60 + shape.length * 6 > available ? 2 : 1
  return lines * 13 + statusLines * 15 + 8
}

const ROLE_STYLES: Readonly<Record<NodeVisualRole | OperationVisualRole, Omit<VisualStyle, 'role'>>> = {
  input: { fill: '#f1f5f9', border: '#64748b', geometryKind: 'image-slab' },
  preprocess: { fill: '#fde8c8', stripe: '#ea8c55', border: '#b45309', geometryKind: 'tensor' },
  conv: { fill: '#fde6b4', stripe: '#ee8b4b', border: '#b45309', geometryKind: 'tensor' },
  pool: { fill: '#e05a3f', stripe: '#b91c1c', border: '#991b1b', geometryKind: 'tensor' },
  shortcut: { fill: '#fef3c7', border: '#d97706', geometryKind: 'tensor' },
  norm: { fill: '#e0f2fe', stripe: '#38bdf8', border: '#0284c7', geometryKind: 'tensor' },
  attention: { fill: '#ccfbf1', stripe: '#14b8a6', border: '#0f766e', geometryKind: 'tensor' },
  merge: { fill: '#dbeafe', stripe: '#60a5fa', border: '#1d4ed8', geometryKind: 'tensor' },
  concat: { fill: '#dbeafe', stripe: '#3b82f6', border: '#1d4ed8', geometryKind: 'tensor' },
  fc: { fill: '#bfdbfe', stripe: '#60a5fa', border: '#1d4ed8', geometryKind: 'tensor' },
  softmax: { fill: '#ddd6fe', stripe: '#8b5cf6', border: '#6d28d9', geometryKind: 'tensor' },
  artifact: { fill: '#f1f5f9', border: '#475569', geometryKind: 'prism' },
  add: { fill: '#4ade80', border: '#15803d', geometryKind: 'op-sphere' },
  op: { fill: '#e2e8f0', border: '#475569', geometryKind: 'op-badge' },
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function normalizeShape(shape?: readonly number[]): readonly [number, number, number] | undefined {
  if (!shape || shape.length < 3) return undefined
  const len = shape.length
  const c = Number(shape[len - 3])
  const h = Number(shape[len - 2])
  const w = Number(shape[len - 1])
  if (!Number.isFinite(c) || !Number.isFinite(h) || !Number.isFinite(w) || c <= 0 || h <= 0 || w <= 0) {
    return undefined
  }
  return [c, h, w]
}

export function styleForRole(role: NodeVisualRole | OperationVisualRole): VisualStyle {
  return { role, ...ROLE_STYLES[role] }
}

function geometryForIcon(icon: PipelineIcon): { kind: GeometryKind; role: NodeVisualRole } {
  if (icon === 'conv') return { kind: 'kernel-plate', role: 'conv' }
  if (icon === 'hist' || icon === 'curve') return { kind: 'hist-bars', role: 'artifact' }
  if (icon === 'points') return { kind: 'points-plane', role: 'artifact' }
  if (icon === 'image' || icon === 'labels') return { kind: 'image-slab', role: 'input' }
  return { kind: 'prism', role: 'artifact' }
}

function mapSpatial(dim: number, minPx: number, maxPx: number) {
  const minLog = Math.log2(4)
  const maxLog = Math.log2(224)
  const t = clamp((Math.log2(clamp(dim, 4, 224)) - minLog) / (maxLog - minLog), 0, 1)
  return Math.round(minPx + t * (maxPx - minPx))
}

function mapChannels(channels: number, minPx = 10, maxPx = 44) {
  const minLog = Math.log2(2)
  const maxLog = Math.log2(2049)
  const t = clamp((Math.log2(clamp(channels, 1, 2048) + 1) - minLog) / (maxLog - minLog), 0, 1)
  return Math.round(minPx + t * (maxPx - minPx))
}

export function formatTensorShape(shape: readonly [number, number, number]): string {
  const [c, h, w] = shape
  return h === 1 && w === 1 ? `${c} 维` : `${c}×${h}×${w}`
}

export interface RuntimeSizingHint {
  shape?: readonly number[]
  aspectWidth?: number
  aspectHeight?: number
}

export function hasBackendImage(node: DataNode) {
  return node.renderers.some(renderer => renderer.rendererId === 'backend-image')
}

export function resolveTensorBoxSize(node: DataNode, runtime?: RuntimeSizingHint): NodeBoxMetrics {
  const icon = pipelineIcon(node)
  const effectiveShape = normalizeShape(runtime?.shape) ?? normalizeShape(node.visual?.shape)
  const explicitRole = node.visual?.role
  const { type } = node.schema
  if (type === 'matrix') {
    const [rows, cols] = runtime?.shape?.slice(-2) ?? node.schema.shape ?? []
    const w = runtime?.aspectWidth ?? Number(cols)
    const h = runtime?.aspectHeight ?? Number(rows)
    const aspect = w > 0 && h > 0 ? w / h : 1
    const faceHeight = Math.min(84, 96 / aspect)
    const faceWidth = faceHeight * aspect
    return {
      boxWidth: 8, boxHeight: faceHeight, boxDepth: faceWidth / RIGHT_FACE_SCREEN_SCALE,
      layoutWidth: slabWidth(faceWidth), layoutHeight: Math.ceil(faceHeight) + 54,
      style: { ...styleForRole('artifact'), geometryKind: 'image-slab' },
      spatial: true, icon,
    }
  }

  if (effectiveShape && explicitRole && explicitRole !== 'input') {
    const [c, h, w] = effectiveShape
    const baseStyle = styleForRole(explicitRole)
    const isVector = h === 1 && w === 1
    if (isVector) {
      const boxHeight = clamp(Math.round(54 + Math.log2(c + 1) * 3.1), 62, 90)
      const boxWidth = 14
      const boxDepth = 52
      return {
        boxWidth,
        boxHeight,
        boxDepth,
        layoutWidth: Math.max(88, Math.round(boxWidth + boxDepth * 0.48 + 38)),
        layoutHeight: boxHeight + 50,
        style: baseStyle,
        shape: effectiveShape,
        shapeLabel: formatTensorShape(effectiveShape),
        spatial: true,
        icon,
      }
    }
    const isPool = explicitRole === 'pool'
    const boxHeight = mapSpatial(h, 30, 88)
    const boxDepth = Math.round(mapSpatial(w, 30, 88) / RIGHT_FACE_SCREEN_SCALE)
    const boxWidth = isPool ? 8 : mapChannels(c, 12, 44)
    return {
      boxWidth,
      boxHeight,
      boxDepth,
      layoutWidth: clamp(Math.round(boxWidth + boxDepth * 0.48 + 38), 76, 136),
      layoutHeight: clamp(Math.round(boxHeight + boxDepth * 0.22 + 46), 86, 152),
      style: baseStyle,
      shape: effectiveShape,
      shapeLabel: formatTensorShape(effectiveShape),
      spatial: true,
      icon,
    }
  }

  // Traditional CV or input image nodes: preserve clean 2D aspect ratio on a crisp 3D plate
  const rw = runtime?.aspectWidth
  const rh = runtime?.aspectHeight
  const ratio = rw && rh && rw > 0 && rh > 0 ? clamp(rw / rh, 0.5, 2) : undefined

  if (icon === 'image' || icon === 'labels' || explicitRole === 'input' || hasBackendImage(node)) {
    let faceW = 86
    let faceH = 68
    if (ratio) {
      if (ratio >= 1) {
        faceW = ratio >= 1.5 ? 104 : 92
        faceH = clamp(Math.round(faceW / ratio), 50, 92)
      } else {
        faceH = 92
        faceW = clamp(Math.round(faceH * ratio), 44, 92)
      }
    }
    return {
      boxWidth: 8,
      boxHeight: faceH,
      boxDepth: faceW / RIGHT_FACE_SCREEN_SCALE,
      layoutWidth: slabWidth(faceW),
      layoutHeight: faceH + 54,
      style: { ...styleForRole(explicitRole ?? 'input'), geometryKind: 'image-slab' },
      shape: effectiveShape,
      shapeLabel: effectiveShape ? formatTensorShape(effectiveShape) : undefined,
      spatial: true,
      icon,
    }
  }

  const semantic = geometryForIcon(icon)
  const style: VisualStyle = {
    ...styleForRole(explicitRole ?? semantic.role),
    geometryKind: semantic.kind,
  }
  const faceWidth = semantic.kind === 'kernel-plate' ? 58 : semantic.kind === 'hist-bars' ? 74 : 76
  const boxHeight = semantic.kind === 'kernel-plate' ? 56 : semantic.kind === 'hist-bars' ? 54 : 58
  return {
    boxWidth: 8,
    boxHeight,
    boxDepth: faceWidth / RIGHT_FACE_SCREEN_SCALE,
    layoutWidth: slabWidth(faceWidth),
    layoutHeight: boxHeight + 48,
    style,
    shape: effectiveShape,
    shapeLabel: effectiveShape ? formatTensorShape(effectiveShape) : undefined,
    spatial: true,
    icon,
  }
}

export function resolveOperationMetrics(opNode: Pick<OperationNode, 'id' | 'operationId' | 'visualRole' | 'label'>): NodeBoxMetrics {
  const role: OperationVisualRole = opNode.visualRole ?? (
    opNode.operationId === 'deep-micro-merge-2' ? 'add'
      : opNode.operationId === 'deep-micro-merge-4' ? 'concat'
        : 'op'
  )
  if (role === 'add' || role === 'concat') {
    return {
      boxWidth: 22,
      boxHeight: 22,
      boxDepth: 22,
      layoutWidth: 30,
      layoutHeight: 56,
      style: { ...styleForRole(role), geometryKind: 'op-sphere' },
      spatial: false,
    }
  }
  return {
    boxWidth: 20,
    boxHeight: 20,
    boxDepth: 12,
    layoutWidth: 28,
    layoutHeight: 54,
    style: { ...styleForRole(role), geometryKind: 'op-badge' },
    spatial: false,
  }
}

export function buildCompressedStageSlices(
  stage: ProjectedStage,
  dataNodeMap: ReadonlyMap<string, DataNode>,
  runtimeShapes?: Readonly<Record<string, RuntimeSizingHint>>,
): CompressedStageMetrics {
  const candidateIds = stage.internalDataNodeIds.filter(id => dataNodeMap.has(id))
  const sampledIds = candidateIds.length <= 6
    ? candidateIds
    : candidateIds.filter((_, idx) => idx === 0 || idx === candidateIds.length - 1 || idx % Math.ceil(candidateIds.length / 5) === 0).slice(0, 6)

  const slices: CompressedStageSlice[] = sampledIds.map(id => {
    const node = dataNodeMap.get(id)!
    const metrics = resolveTensorBoxSize(node, runtimeShapes?.[id])
    const role: NodeVisualRole = (node.visual?.role as NodeVisualRole | undefined) ?? 'conv'
    const roleStyle = styleForRole(role)
    const sliceThickness = role === 'pool' ? 7 : clamp(Math.round(metrics.boxWidth * 0.45), 9, 16)
    return {
      id,
      label: node.label,
      role,
      fill: roleStyle.fill,
      stripe: roleStyle.stripe,
      border: roleStyle.border,
      thickness: sliceThickness,
      height: clamp(metrics.boxHeight, 44, 88),
      depth: clamp(metrics.boxDepth, 26, 108),
    }
  })

  if (!slices.length) {
    const fallback = styleForRole('conv')
    slices.push({
      id: stage.id,
      label: stage.name,
      role: 'conv',
      fill: fallback.fill,
      stripe: fallback.stripe,
      border: fallback.border,
      thickness: 16,
      height: 68,
      depth: 36,
    })
  }

  const gap = 2
  const totalThickness = slices.reduce((sum, s) => sum + s.thickness, 0) + Math.max(0, slices.length - 1) * gap
  const maxHeight = Math.max(...slices.map(s => s.height))
  const maxDepth = Math.max(...slices.map(s => s.depth))

  const firstShape = candidateIds.length ? normalizeShape(runtimeShapes?.[candidateIds[0]]?.shape ?? dataNodeMap.get(candidateIds[0])?.visual?.shape) : undefined
  const lastShape = candidateIds.length ? normalizeShape(runtimeShapes?.[candidateIds[candidateIds.length - 1]]?.shape ?? dataNodeMap.get(candidateIds[candidateIds.length - 1])?.visual?.shape) : undefined
  let dimLabel = `${stage.steps.length} 步`
  if (firstShape && lastShape) {
    dimLabel = firstShape[0] === lastShape[0]
      ? `${lastShape[0]} · ${lastShape[1]}×${lastShape[2]}`
      : `${firstShape[0]}→${lastShape[0]} · ${lastShape[1]}×${lastShape[2]}`
  }

  return {
    slices,
    boxWidth: totalThickness,
    boxHeight: maxHeight,
    boxDepth: maxDepth,
    layoutWidth: clamp(Math.round(totalThickness + maxDepth * 0.46 + 44), 108, 178),
    layoutHeight: clamp(Math.round(maxHeight + maxDepth * 0.22 + 76), 132, 192),
    dimLabel,
  }
}
