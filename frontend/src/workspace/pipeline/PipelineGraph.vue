<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  useId,
  watch,
  watchEffect,
  type Component,
} from 'vue'
import { Box, Maximize2, Minimize2, RotateCcw } from 'lucide-vue-next'
import type { DataStore } from '../../core/data/store'
import type { RuntimeValue } from '../../core/execution/contracts'
import type { PipelineProjection, ProjectedStage } from '../../core/pipeline/projection'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { OperationState } from '../../core/schema/execution'
import type { DataNode } from '../../core/schema/pipeline'
import { matrix } from '../../renderers/shared/artifactValues'
import PipelineDataView from '../inspector/PipelineDataView.vue'
import PipelineMiniPreview from './PipelineMiniPreview.vue'
import {
  buildPlaceholderLayout,
  computeElkLayout,
  edgeHasArrowhead,
  FLOW_LINE_COLOR,
  operationBridge,
  type GraphSceneLayout,
  type SceneNode,
} from './elkLayout'
import { interpolateLayout, TRANSITION_DURATION_MS } from './layoutTransition'
import { buildMiniPreview, type MiniPreviewModel } from './miniPreview'
import { operationIcon, operationIconPaths, pipelineIcon, pipelineIconPaths } from './pipelineIcons'
import { hasBackendImage, bodyHalfHeight, RIGHT_FACE_SCREEN_SCALE, RIGHT_FACE_SHEAR, type RuntimeSizingHint } from './tensorSizing'
import {
  createThreePipelineScene,
  PATH_ACCENT,
  projectedStageWidth,
  type NodeTextureSource,
  type ProjectedAnchor,
  type ThreePipelineScene,
} from './threeScene'

const props = defineProps<{
  projection: PipelineProjection
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  highlightedPath?: ReadonlySet<string>
  statusLabels?: Readonly<Record<string, string>>
  selected?: string
  cursor?: string
  states?: Record<string, OperationState>
  collapsedStages?: ReadonlySet<string>
}>()

const emit = defineEmits<{
  select: [id: string]
  'toggle-stage': [id: string]
  'expand-all': []
  'collapse-all': []
}>()

const scrollRef = ref<HTMLElement>()
const canvasRef = ref<HTMLCanvasElement>()
const markerId = 'pipeline-arrow-' + useId().replace(/[^a-zA-Z0-9-]/g, '')

const webglActive = ref(false)
const orbitEnabled = ref(false)
const anchors = shallowRef<ReadonlyMap<string, ProjectedAnchor>>(new Map())

const seenData = ref(new Set<string>())
const seenOperations = ref(new Set<string>())
const measuredSizes = reactive<Record<string, { width: number; height: number }>>({})
const loadedImages = reactive<Record<string, HTMLImageElement>>({})
const mediaErrors = reactive<Record<string, boolean>>({})

let sceneController: ThreePipelineScene | undefined
let layoutToken = 0

function isReducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-reduced-motion')) return true
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

function readTensorShape(value: unknown): readonly number[] | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = (value as { shape?: unknown }).shape
  return Array.isArray(raw) && raw.every(v => typeof v === 'number') ? (raw as readonly number[]) : undefined
}

const inputBounds = computed(() => {
  for (const input of props.projection.inputs) {
    const measured = measuredSizes[input.id]
    if (measured) return measured
    const refItem = props.refs[input.id]
    if (!refItem) continue
    const data = props.store.read(refItem)
    const w = typeof data.metadata?.width === 'number' ? data.metadata.width : undefined
    const h = typeof data.metadata?.height === 'number' ? data.metadata.height : undefined
    if (w && h) return { width: w, height: h }
    const mat = matrix(data)
    if (mat && mat.cols > 0 && mat.rows > 0) return { width: mat.cols, height: mat.rows }
  }
  return undefined
})

const runtimeSizing = computed<Record<string, RuntimeSizingHint>>(() => {
  const hints: Record<string, RuntimeSizingHint> = {}
  const allData = new Map<string, DataNode>()
  for (const d of props.projection.inputs) allData.set(d.id, d)
  for (const d of props.projection.outputs) allData.set(d.id, d)
  for (const op of props.projection.graph) {
    for (const input of op.inputs) allData.set(input.data.id, input.data)
    for (const output of op.outputs) allData.set(output.data.id, output.data)
  }

  for (const [id, node] of allData.entries()) {
    const measured = measuredSizes[id]
    const refItem = props.refs[id]
    const artifact = refItem ? props.store.read(refItem) : undefined
    const runtimeShape = artifact ? readTensorShape(artifact.value) : undefined
    const mw = measured?.width ?? (typeof artifact?.metadata?.width === 'number' ? artifact.metadata.width : undefined)
    const mh = measured?.height ?? (typeof artifact?.metadata?.height === 'number' ? artifact.metadata.height : undefined)

    let aspectWidth = mw
    let aspectHeight = mh
    if ((!aspectWidth || !aspectHeight) && artifact) {
      const mat = matrix(artifact)
      if (mat && mat.cols > 0 && mat.rows > 0) {
        aspectWidth = mat.cols
        aspectHeight = mat.rows
      }
    }
    if ((!aspectWidth || !aspectHeight) && (pipelineIcon(node) === 'points' || hasBackendImage(node)) && inputBounds.value) {
      aspectWidth = inputBounds.value.width
      aspectHeight = inputBounds.value.height
    }
    if (runtimeShape || (aspectWidth && aspectHeight)) {
      hints[id] = { shape: runtimeShape, aspectWidth, aspectHeight }
    }
  }
  return hints
})

const EMPTY_LAYOUT: GraphSceneLayout = {
  signature: '',
  width: 240,
  height: 180,
  nodes: [],
  stageBoxes: [],
  edges: [],
  isPlaceholder: true,
}
// 首个 ELK 布局就绪前保持空画布，之后重算期间保持上一帧，避免临时布局造成闪烁。
const activeLayout = shallowRef<GraphSceneLayout>(EMPTY_LAYOUT)
const displayLayout = shallowRef<GraphSceneLayout>(EMPTY_LAYOUT)
const stageWidth = computed(() =>
  webglActive.value ? projectedStageWidth(displayLayout.value.width) : displayLayout.value.width)
const layoutReady = computed(() => displayLayout.value !== EMPTY_LAYOUT)
const layoutFailed = ref(false)
let layoutInputs: { projection: unknown; collapsed: unknown; sizingKey: string } | undefined
let lastProjection: PipelineProjection | undefined
let transitionRafId = 0

function sizingKeyOf(hints: Readonly<Record<string, RuntimeSizingHint>>): string {
  const keys = Object.keys(hints).sort()
  if (!keys.length) return ''
  return keys.map(k => {
    const h = hints[k]
    return `${k}:${h.aspectWidth ?? ''}x${h.aspectHeight ?? ''}:${h.shape?.join('x') ?? ''}`
  }).join('|')
}

function cancelTransition() {
  if (transitionRafId) {
    cancelAnimationFrame(transitionRafId)
    transitionRafId = 0
  }
}

function currentSceneState() {
  return {
    selected: props.selected,
    cursor: props.cursor,
    runningIds: runningIds.value,
    highlightedPath: props.highlightedPath,
    reducedMotion: isReducedMotion(),
    textures: nodeTextures.value,
  }
}

function applyDisplayLayout(nextLayout: GraphSceneLayout) {
  // 先更新 3D 场景拿到新投影锚点，再同步更新 displayLayout，使同一帧只触发一次 DOM 刷新。
  if (sceneController?.webglAvailable && nextLayout !== EMPTY_LAYOUT) {
    sceneController.updateLayout(nextLayout, currentSceneState())
  }
  displayLayout.value = nextLayout
}

function commitLayout(resolved: GraphSceneLayout) {
  cancelTransition()
  const switchedProjection = lastProjection !== props.projection
  const firstRender = activeLayout.value === EMPTY_LAYOUT
  lastProjection = props.projection
  activeLayout.value = resolved
  if (firstRender || switchedProjection || isReducedMotion()) {
    applyDisplayLayout(resolved)
    return
  }
  const from = displayLayout.value
  const startTime = performance.now()
  applyDisplayLayout(interpolateLayout(from, resolved, 0))
  const step = (now: number) => {
    const progress = Math.min(1, (now - startTime) / TRANSITION_DURATION_MS)
    if (progress >= 1) {
      transitionRafId = 0
      applyDisplayLayout(resolved)
      return
    }
    applyDisplayLayout(interpolateLayout(from, resolved, progress))
    transitionRafId = requestAnimationFrame(step)
  }
  transitionRafId = requestAnimationFrame(step)
}

watch(
  [() => props.projection, () => props.collapsedStages, runtimeSizing],
  () => {
    const sKey = sizingKeyOf(runtimeSizing.value)
    const sameInputs = layoutInputs?.projection === props.projection && layoutInputs?.collapsed === props.collapsedStages
    if (sameInputs && sKey === layoutInputs?.sizingKey) return
    const token = ++layoutToken
    layoutInputs = { projection: props.projection, collapsed: props.collapsedStages, sizingKey: sKey }
    computeElkLayout(props.projection, props.collapsedStages, runtimeSizing.value)
      .then(resolved => {
        if (token !== layoutToken) return
        layoutFailed.value = false
        // 仅产物尺寸提示变化且布局未变时不更新，避免无谓重绘
        if (sameInputs && resolved.signature === activeLayout.value.signature) return
        commitLayout(resolved)
      })
      .catch(() => {
        if (token !== layoutToken) return
        layoutFailed.value = true
        commitLayout(buildPlaceholderLayout(props.projection, props.collapsedStages, runtimeSizing.value))
      })
  },
  { immediate: true },
)

const collapsibleStages = computed(() => props.projection.stages.filter(stage => stage.collapsible))
const hasCollapsibleStages = computed(() => collapsibleStages.value.length > 0)
const collapsedCount = computed(() => collapsibleStages.value.filter(s => props.collapsedStages?.has(s.id)).length)
const allExpanded = computed(() => collapsedCount.value === 0)
const allCollapsed = computed(() => collapsibleStages.value.length > 0 && collapsedCount.value === collapsibleStages.value.length)

watch(() => props.projection, () => {
  seenData.value = new Set()
  seenOperations.value = new Set()
  for (const key of Object.keys(measuredSizes)) delete measuredSizes[key]
  for (const key of Object.keys(loadedImages)) delete loadedImages[key]
  for (const key of Object.keys(mediaErrors)) delete mediaErrors[key]
})

watch(() => props.refs, (next, prev) => {
  for (const key of Object.keys(measuredSizes)) {
    if (next[key] !== prev?.[key]) delete measuredSizes[key]
  }
  for (const key of Object.keys(loadedImages)) {
    if (next[key] !== prev?.[key]) delete loadedImages[key]
  }
  for (const key of Object.keys(mediaErrors)) {
    if (next[key] !== prev?.[key]) delete mediaErrors[key]
  }
})

// 选中节点滚入可视区；节点尚未出现（展开模块后等待新布局）时，布局就绪后再滚动
let pendingScrollId: string | undefined

function scrollSelectedIntoView() {
  const id = pendingScrollId
  if (!id) return
  const el = scrollRef.value?.querySelector(`[data-node="${id}"]`) as HTMLElement | null
  if (!el) return
  pendingScrollId = undefined
  if (typeof el.scrollIntoView !== 'function') return
  el.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: isReducedMotion() ? 'auto' : 'smooth' })
}

watch(() => props.selected, async id => {
  pendingScrollId = id
  if (!id) return
  await nextTick()
  scrollSelectedIntoView()
})

watch(displayLayout, () => scrollSelectedIntoView(), { flush: 'post' })

watchEffect(() => {
  const data = new Set(seenData.value)
  const operations = new Set(seenOperations.value)
  for (const id of Object.keys(props.refs)) data.add(id)
  for (const [id, state] of Object.entries(props.states ?? {})) if (state.status === 'succeeded') operations.add(id)
  if (data.size !== seenData.value.size) seenData.value = data
  if (operations.size !== seenOperations.value.size) seenOperations.value = operations
})

function thumbnail(node: DataNode) {
  const renderer = node.renderers.find(renderer => renderer.source === 'actual'
    && props.registry.renderers.get(renderer.rendererId)?.definition.component === 'ImageRenderer')
  return renderer ? { ...node, defaultRenderer: renderer.rendererId, renderers: [renderer] } : undefined
}

function hasAvailableThumbnailImage(node: DataNode, artifact?: RuntimeValue): boolean {
  const thumb = thumbnail(node)
  if (!thumb || !artifact) return false
  const value = artifact.value
  if (value && typeof value === 'object' && 'skipped' in value && (value as { skipped?: boolean }).skipped) {
    return false
  }
  const pngField = thumb.renderers[0]?.options?.pngField
  if (typeof pngField === 'string') {
    const fieldVal = value && typeof value === 'object' ? (value as Record<string, unknown>)[pngField] : undefined
    return typeof fieldVal === 'string' && fieldVal.length > 0
  }
  if (value && typeof value === 'object' && !(value instanceof Blob) && !('rows' in value)) {
    const record = value as Record<string, unknown>
    if (record.kind === 'png-base64') return typeof record.base64 === 'string' && record.base64.length > 0
    if (record.kind === 'image-url') return typeof record.url === 'string' && record.url.length > 0
    return false
  }
  return true
}

function dataFaceAspect(node: SceneNode): number {
  const w = node.metrics.boxDepth * RIGHT_FACE_SCREEN_SCALE
  const h = Math.max(1, node.metrics.boxHeight)
  return w / h
}

const dataNodeMap = computed(() => {
  const map = new Map<string, DataNode>()
  for (const d of props.projection.inputs) map.set(d.id, d)
  for (const d of props.projection.outputs) map.set(d.id, d)
  for (const op of props.projection.graph) {
    for (const input of op.inputs) map.set(input.data.id, input.data)
    for (const output of op.outputs) map.set(output.data.id, output.data)
  }
  return map
})

function stagePreviewItems(stage: ProjectedStage): Array<{ id: string; node?: DataNode; mini?: MiniPreviewModel }> {
  const result: Array<{ id: string; node?: DataNode; mini?: MiniPreviewModel }> = []
  const candidateIds = stage.previewNodeIds.some(id => props.refs[id])
    ? stage.previewNodeIds
    : stage.outputNodeIds
  for (const id of candidateIds) {
    const dataNode = dataNodeMap.value.get(id)
    const refItem = props.refs[id]
    if (!dataNode || !refItem) continue
    const artifact = props.store.read(refItem)
    if (hasAvailableThumbnailImage(dataNode, artifact)) {
      const thumb = thumbnail(dataNode)
      if (thumb) result.push({ id, node: thumb })
    } else {
      const mini = buildMiniPreview(pipelineIcon(dataNode), artifact, inputBounds.value)
      if (mini) result.push({ id, mini })
    }
    if (result.length >= 4) break
  }
  return result
}

function miniToCanvas(model: MiniPreviewModel, faceAspect = 100 / 84): HTMLCanvasElement | undefined {
  if (typeof document === 'undefined') return undefined
  const aspect = Math.max(0.35, Math.min(2.2, faceAspect || 100 / 84))
  const w = Math.max(112, Math.round(140 * Math.sqrt(aspect)))
  const h = Math.max(112, Math.round(w / aspect))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)

  const padX = Math.max(6, Math.round(w * 0.06))
  const padY = Math.max(8, Math.round(h * 0.09))
  const innerW = w - padX * 2
  const innerH = h - padY * 2
  const palette = ['#255c99', '#198754', '#c27803', '#7b4ca0', '#0f766e', '#b45309']

  if (model.kind === 'hist') {
    const baseY = h - padY
    ctx.strokeStyle = '#9aa7b8'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(padX, baseY)
    ctx.lineTo(w - padX, baseY)
    ctx.stroke()

    const count = Math.max(1, model.bars.length)
    const bw = Math.max(2, (innerW / count) * 0.78)
    model.bars.forEach((bar, i) => {
      const bh = Math.max(3, bar * innerH)
      ctx.fillStyle = model.colors?.[i] ?? '#255c99'
      ctx.fillRect(padX + (i / count) * innerW, baseY - bh, bw, bh)
    })
    if (model.thresholdPos !== undefined) {
      const tx = padX + model.thresholdPos * innerW
      ctx.save()
      ctx.strokeStyle = '#c2410c'
      ctx.lineWidth = 2
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(tx, padY)
      ctx.lineTo(tx, baseY + 2)
      ctx.stroke()
      ctx.restore()
    }
  } else if (model.kind === 'curve' && model.points.length > 1) {
    const baseY = h - padY
    ctx.strokeStyle = '#9aa7b8'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(padX, padY)
    ctx.lineTo(padX, baseY)
    ctx.lineTo(w - padX, baseY)
    ctx.stroke()

    ctx.fillStyle = 'rgba(37, 92, 153, 0.16)'
    ctx.beginPath()
    ctx.moveTo(padX, baseY)
    model.points.forEach(pt => {
      ctx.lineTo(padX + pt.x * innerW, baseY - pt.y * innerH)
    })
    ctx.lineTo(w - padX, baseY)
    ctx.closePath()
    ctx.fill()

    ctx.strokeStyle = '#255c99'
    ctx.lineWidth = 2.4
    ctx.beginPath()
    model.points.forEach((pt, idx) => {
      const px = padX + pt.x * innerW
      const py = baseY - pt.y * innerH
      if (idx === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    })
    ctx.stroke()

    if (model.markerPos !== undefined) {
      const mx = padX + model.markerPos * innerW
      ctx.save()
      ctx.strokeStyle = '#c2410c'
      ctx.lineWidth = 2
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(mx, padY)
      ctx.lineTo(mx, baseY)
      ctx.stroke()
      ctx.restore()
    }
  } else if (model.kind === 'heatmap') {
    const gap = 1
    const cw = Math.max(2, (w - padX * 2) / model.cols - gap)
    const ch = Math.max(2, (h - padY * 2) / model.rows - gap)
    for (const cell of model.cells) {
      const alpha = (0.14 + Math.min(1, Math.abs(cell.norm)) * 0.78).toFixed(2)
      ctx.fillStyle = cell.norm < 0 ? `rgba(107, 56, 150, ${alpha})` : `rgba(37, 92, 153, ${alpha})`
      ctx.fillRect(padX + (cell.c / model.cols) * innerW, padY + (cell.r / model.rows) * innerH, cw, ch)
    }
  } else if (model.kind === 'scatter') {
    ctx.fillStyle = '#f8fafc'
    ctx.fillRect(padX, padY, innerW, innerH)
    ctx.strokeStyle = '#d6dee8'
    ctx.lineWidth = 1
    ctx.strokeRect(padX, padY, innerW, innerH)
    ctx.fillStyle = '#b44d27'
    for (const pt of model.points) {
      ctx.beginPath()
      ctx.arc(padX + pt.x * innerW, padY + pt.y * innerH, 2.4, 0, Math.PI * 2)
      ctx.fill()
    }
  } else if (model.kind === 'labels' && model.mode === 'grid') {
    const cw = Math.max(2, innerW / model.cols - 0.8)
    const ch = Math.max(2, innerH / model.rows - 0.8)
    for (const cell of model.cells) {
      ctx.fillStyle = cell.group < 0 ? '#eef2f6' : palette[cell.group % palette.length]
      ctx.fillRect(padX + (cell.c / model.cols) * innerW, padY + (cell.r / model.rows) * innerH, cw, ch)
    }
  } else if (model.kind === 'labels') {
    const baseY = h - padY
    const bw = Math.max(3, (innerW / Math.max(1, model.bars.length)) * 0.78)
    model.bars.forEach((bar, i) => {
      const bh = Math.max(3, bar * innerH)
      ctx.fillStyle = palette[i % palette.length]
      ctx.fillRect(padX + (i / model.bars.length) * innerW, baseY - bh, bw, bh)
    })
  } else if (model.kind === 'ranked-bars') {
    const items = model.items.slice(0, 4)
    const captionRoom = model.caption ? 18 : 0
    const availH = Math.max(40, innerH - captionRoom)
    const slotH = availH / Math.max(1, items.length)
    const fontSize = Math.max(11, Math.min(14, Math.round(Math.min(w, slotH * 2.2) * 0.12)))
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`
    ctx.textBaseline = 'top'
    items.forEach((item, i) => {
      const y = padY + i * slotH
      ctx.fillStyle = '#334155'
      ctx.fillText(item.label.slice(0, w < 125 ? 5 : 8), padX, y)
      const barY = y + fontSize + 4
      const barH = Math.max(5, Math.min(10, slotH - fontSize - 8))
      ctx.fillStyle = '#e2e8f0'
      ctx.fillRect(padX, barY, innerW, barH)
      ctx.fillStyle = item.color ?? palette[i % palette.length]
      ctx.fillRect(padX, barY, Math.max(6, item.value * innerW), barH)
    })
    if (model.caption) {
      ctx.fillStyle = '#64748b'
      ctx.font = '600 11px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillText(model.caption, w / 2, h - 4)
    }
  } else if (model.kind === 'status') {
    ctx.fillStyle = '#f8fafc'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#e2e8f0'
    ctx.lineWidth = 4
    for (let offset = -h; offset < w + h; offset += 16) {
      ctx.beginPath()
      ctx.moveTo(offset, h)
      ctx.lineTo(offset + h, 0)
      ctx.stroke()
    }
    const accent = model.tone === 'skipped' ? '#9a5b13' : '#475569'
    if (model.icon && typeof Path2D === 'function') {
      ctx.save()
      const iconSize = 24
      ctx.translate(w / 2 - iconSize / 2, h / 2 - iconSize / 2 - 10)
      ctx.strokeStyle = accent
      ctx.lineWidth = 1.8
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke(new Path2D(pipelineIconPaths[model.icon]))
      ctx.restore()
    }
    ctx.fillStyle = accent
    ctx.font = '600 13px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(model.title, w / 2, model.icon ? h / 2 + 16 : h / 2)
  }
  return canvas
}

function sourceSize(source: NodeTextureSource) {
  return source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height }
}

function buildMosaicCanvas(images: NodeTextureSource[], faceAspect: number): HTMLCanvasElement | undefined {
  if (!images.length || typeof document === 'undefined') return undefined
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = Math.round(160 / Math.max(0.5, Math.min(2, faceAspect)))
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const drawContained = (source: NodeTextureSource, x: number, y: number, width: number, height: number) => {
    const { width: sw, height: sh } = sourceSize(source)
    if (!sw || !sh) return
    const scale = Math.min(width / sw, height / sh)
    const drawWidth = sw * scale
    const drawHeight = sh * scale
    ctx.drawImage(source, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight)
  }
  if (images.length === 1) {
    drawContained(images[0], 0, 0, canvas.width, canvas.height)
    return canvas
  }
  images.slice(0, 4).forEach((img, idx) => {
    const col = idx % 2
    const row = Math.floor(idx / 2)
    const cellWidth = canvas.width / 2
    const cellHeight = canvas.height / 2
    drawContained(img, col * cellWidth + 1, row * cellHeight + 1, cellWidth - 2, cellHeight - 2)
  })
  return canvas
}

const nodeTextures = computed<Map<string, NodeTextureSource>>(() => {
  const map = new Map<string, NodeTextureSource>()
  if (!webglActive.value) return map
  for (const node of activeLayout.value.nodes) {
    if (node.kind === 'data' && node.data) {
      const refItem = props.refs[node.id]
      if (!refItem) continue
      const artifact = props.store.read(refItem)
      if (hasAvailableThumbnailImage(node.data, artifact)) {
        const img = loadedImages[node.id]
        if (img && img.complete && img.naturalWidth > 0) map.set(node.id, img)
        continue
      }
      if (!mediaErrors[node.id]) {
        const mini = buildMiniPreview(node.metrics.icon ?? 'data', artifact, inputBounds.value)
        const canvas = mini ? miniToCanvas(mini, dataFaceAspect(node)) : undefined
        if (canvas) map.set(node.id, canvas)
      }
    } else if (node.kind === 'stage' && node.stageData) {
      const items = stagePreviewItems(node.stageData)
      const faceAspect = node.compressed
        ? (node.compressed.boxDepth * RIGHT_FACE_SCREEN_SCALE) / Math.max(1, node.compressed.boxHeight)
        : 1
      const sources: NodeTextureSource[] = []
      for (const item of items) {
        if (item.node) {
          const img = loadedImages[item.id]
          if (img && img.complete && img.naturalWidth > 0) sources.push(img)
        } else if (item.mini) {
          const canvas = miniToCanvas(item.mini, items.length === 1 ? faceAspect : 100 / 84)
          if (canvas) sources.push(canvas)
        }
      }
      const mosaic = node.compressed ? buildMosaicCanvas(sources, faceAspect) : undefined
      if (mosaic) map.set(node.id, mosaic)
    }
  }
  return map
})

const runningIds = computed(() => {
  const set = new Set<string>()
  for (const [id, st] of Object.entries(props.states ?? {})) {
    if (st.status === 'running') set.add(id)
  }
  return set
})

const canvasNodes = computed(() => displayLayout.value.nodes.map(node => {
  const refItem = props.refs[node.id]
  const artifact = node.kind === 'data' && refItem ? props.store.read(refItem) : undefined
  const useThumb = Boolean(node.kind === 'data' && node.data && refItem && hasAvailableThumbnailImage(node.data, artifact))
  const thumb = useThumb && node.data ? thumbnail(node.data) : undefined
  const icon = node.metrics.icon
  const mini = node.kind === 'data' && !useThumb && artifact && !mediaErrors[node.id]
    ? buildMiniPreview(icon ?? 'data', artifact, inputBounds.value)
    : undefined
  const anchor = anchors.value.get(node.key)
  const fallbackBox = {
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
  }
  const box = webglActive.value && anchor ? anchor : fallbackBox
  const stagePreviews = node.kind === 'stage' && node.stageData ? stagePreviewItems(node.stageData) : []

  return {
    ...node,
    box,
    thumbnail: thumb,
    icon,
    mini,
    opIcon: node.kind === 'operation' ? operationIcon(node.id, node.stage, node.label) : undefined,
    spatial: node.metrics.spatial,
    hasLiveMedia: Boolean((thumb && refItem && !mediaErrors[node.id]) || mini),
    stagePreviews,
  }
}))

const positionedStageBoxes = computed(() => displayLayout.value.stageBoxes.map(box => {
  const anchor = anchors.value.get('box:' + box.id)
  return {
    ...box,
    screen: webglActive.value && anchor ? anchor : box,
  }
}))

const operationBridges = computed(() => displayLayout.value.nodes
  .filter(node => node.kind === 'operation' && !node.exiting)
  .map(node => ({ key: node.key, points: operationBridge(node) })))

function onDimensions(id: string, size: { width: number; height: number }) {
  measuredSizes[id] = size
}

const faceAngle = Math.atan(-RIGHT_FACE_SHEAR / RIGHT_FACE_SCREEN_SCALE) + 'rad'

function fallbackFaceWidth(node: SceneNode) {
  return node.metrics.boxDepth * RIGHT_FACE_SCREEN_SCALE
}

function onMediaLoad(id: string, event: Event) {
  const target = event.target
  if (target instanceof HTMLImageElement && target.naturalWidth > 0) {
    mediaErrors[id] = false
    loadedImages[id] = target
  }
}

function onMediaError(id: string, event: Event) {
  if (event.target instanceof HTMLImageElement) {
    delete loadedImages[id]
    mediaErrors[id] = true
  }
}

function stageStatus(stage: ProjectedStage) {
  const ops = stage.operationNodeIds
  const label = props.statusLabels?.[ops[0]]
  if (label) return { label, tone: stateKind(label), hasCursor: false }
  const total = ops.length
  let done = 0
  let running = false
  let failed = false
  for (const opId of ops) {
    const st = props.states?.[opId]?.status
    if (st === 'succeeded') done++
    else if (st === 'running') running = true
    else if (st === 'failed' || st === 'cancelled') failed = true
  }
  const hasCursor = Boolean(props.cursor && ops.includes(props.cursor))
  if (failed) return { label: `失败 ${done}/${total}`, tone: 'error', hasCursor }
  if (running) return { label: `运行中 ${done}/${total}`, tone: 'running', hasCursor }
  if (total > 0 && done === total) return { label: `已完成 ${done}/${total}`, tone: 'ready', hasCursor }
  if (done > 0 || hasCursor) return { label: `${done}/${total}`, tone: 'next', hasCursor }
  return { label: '待运行', tone: 'idle', hasCursor }
}

function state(node: SceneNode) {
  if (props.statusLabels?.[node.id]) return props.statusLabels[node.id]
  if (node.kind === 'stage' && node.stageData) {
    return stageStatus(node.stageData).label
  }
  const producer = node.kind === 'data' ? props.projection.producers[node.id] : node.id
  const operation = producer ? props.states?.[producer] : undefined
  if (operation?.status === 'failed') return '失败'
  if (operation?.status === 'cancelled') return '已取消'
  if (operation?.status === 'running') return '运行中'
  if (node.kind === 'data') {
    const refItem = props.refs[node.id]
    if (refItem) {
      const artifact = props.store.read(refItem)
      const value = artifact.value
      if (value && typeof value === 'object' && 'rows' in value && value.rows === 0) return '有效空结果'
      if (node.data?.schema.type === 'keypoints') {
        const points = matrix(artifact)
        if (points?.rows === 1 && points.values?.[0] < 0) return '有效空结果'
      }
      return '已就绪'
    }
    return seenData.value.has(node.id) ? '已失效' : '待运行'
  }
  if (operation?.status === 'succeeded') return '已就绪'
  if (props.cursor === node.id) return '下一步'
  return seenOperations.value.has(node.id) ? '已失效' : '待运行'
}

function stateKind(label: string) {
  if (label === '纯预测' || label === '检测帧' || label === '已就绪' || label === '有效空结果' || label.startsWith('已完成')) return 'ready'
  if (label.startsWith('运行中')) return 'running'
  if (label.startsWith('失败') || label === '已取消') return 'error'
  if (label === '下一步' || /^\d+\/\d+$/.test(label)) return 'next'
  if (label === '已失效') return 'stale'
  return 'idle'
}

function toggleOrbit() {
  orbitEnabled.value = !orbitEnabled.value
  sceneController?.setInteractive(orbitEnabled.value)
}

function resetView() {
  sceneController?.resetCamera()
}

onMounted(() => {
  if (!canvasRef.value) return
  sceneController = createThreePipelineScene(canvasRef.value, {
    onSelect: id => emit('select', id),
    onToggleStage: stageId => emit('toggle-stage', stageId),
    onProjectionUpdate: next => {
      anchors.value = next
    },
  })
  webglActive.value = sceneController.webglAvailable
  if (webglActive.value && displayLayout.value !== EMPTY_LAYOUT) {
    sceneController.updateLayout(displayLayout.value, currentSceneState())
  }
})

watch(
  [() => props.selected, () => props.cursor, () => props.highlightedPath, runningIds, nodeTextures],
  () => {
    sceneController?.updateState(currentSceneState())
  },
  { flush: 'post' },
)

onBeforeUnmount(() => {
  layoutToken++
  cancelTransition()
  sceneController?.dispose()
  sceneController = undefined
})
</script>

<template>
  <section class="panel pipeline" aria-label="处理流程">
    <div class="graph-controls" aria-label="视图与模块控制">
      <div v-if="hasCollapsibleStages" class="control-group" aria-label="模块折叠控制">
        <button
          type="button"
          class="graph-btn"
          data-stage-action="expand-all"
          :disabled="allExpanded"
          @click="emit('expand-all')">全部展开</button>
        <button
          type="button"
          class="graph-btn"
          data-stage-action="collapse-all"
          :disabled="allCollapsed"
          @click="emit('collapse-all')">全部收起</button>
      </div>
      <div class="control-group control-group--view" aria-label="三维视角控制">
        <button
          type="button"
          class="graph-btn"
          :class="{ 'is-active': orbitEnabled }"
          data-graph-action="toggle-orbit"
          :aria-pressed="orbitEnabled"
          @click="toggleOrbit">
          <Box :size="12" aria-hidden="true" />
          <span>3D 视角调整</span>
        </button>
        <button
          v-if="orbitEnabled"
          type="button"
          class="graph-btn"
          data-graph-action="reset-view"
          @click="resetView">
          <RotateCcw :size="12" aria-hidden="true" />
          <span>复位视角</span>
        </button>
      </div>
    </div>

    <div ref="scrollRef" class="diagram-scroll" :class="{ 'is-orbiting': orbitEnabled && webglActive }" role="group" aria-label="算法流程图">
      <div class="diagram-stage" :class="{ 'is-ready': layoutReady }" :style="{ width: stageWidth + 'px', height: displayLayout.height + 'px' }">
        <p v-if="layoutFailed" class="diagram-error" role="alert">流程图布局失败，已显示简化布局</p>
        <canvas
          ref="canvasRef"
          class="pipeline-webgl"
          data-webgl-canvas
          :class="{ 'is-hidden': !webglActive, 'is-interactive': orbitEnabled }" />

        <div
          v-for="box in positionedStageBoxes"
          :key="(box.exiting ? 'exiting-box:' : 'box:') + box.id"
          class="stage-box"
          :class="{ 'is-webgl': webglActive }"
          :aria-hidden="box.exiting ? 'true' : undefined"
          :data-stage-box="box.exiting ? undefined : box.id"
          :data-exiting-stage-box="box.exiting ? box.id : undefined"
          :style="{
            left: box.screen.x + 'px',
            top: box.screen.y + 'px',
            width: box.screen.width + 'px',
            height: box.screen.height + 'px',
            opacity: box.opacity !== undefined && box.opacity < 1 ? box.opacity : undefined,
            pointerEvents: box.exiting ? 'none' : undefined,
            '--stage-accent': box.color,
          }">
          <div class="stage-box-header">
            <span class="stage-box-title">
              <span class="stage-dot" aria-hidden="true"></span>
              <span class="stage-name">{{ box.name }}</span>
              <span class="stage-step-pill">{{ box.stepCount }} 步</span>
            </span>
            <button
              type="button"
              class="stage-icon-btn"
              :tabindex="box.exiting ? -1 : undefined"
              :data-stage-collapse="box.exiting ? undefined : box.id"
              :aria-label="'收起模块：' + box.name"
              title="收起模块"
              @click.stop="emit('toggle-stage', box.id)">
              <Minimize2 :size="13" aria-hidden="true" />
            </button>
          </div>
        </div>

        <svg v-if="!webglActive" class="diagram-edges" :width="displayLayout.width" :height="displayLayout.height" aria-label="实际数据连线">
          <defs>
            <marker :id="markerId" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>
          <g v-for="edge in displayLayout.edges" :key="edge.id" :data-from="edge.from" :data-to="edge.to" :data-port="edge.port">
            <path :d="edge.path" fill="none" :stroke="highlightedPath?.has(edge.from) && highlightedPath.has(edge.to) ? PATH_ACCENT : edge.color" stroke-width="1.65" stroke-opacity="0.82"
              stroke-linejoin="round" stroke-linecap="round" :marker-end="edgeHasArrowhead(edge) ? 'url(#' + markerId + ')' : undefined" />
            <title>{{ edge.from }} → {{ edge.to }} · {{ edge.port }}</title>
          </g>
          <line v-for="bridge in operationBridges" :key="bridge.key" :data-operation-bridge="bridge.key"
            :x1="bridge.points[0].x" :y1="bridge.points[0].y"
            :x2="bridge.points[1].x" :y2="bridge.points[1].y"
            :stroke="FLOW_LINE_COLOR" stroke-width="1.65" stroke-opacity="0.82" />
        </svg>

        <template v-for="node in canvasNodes" :key="(node.exiting ? 'exiting:' : '') + node.key">
          <div
            v-if="node.kind === 'stage' && node.stageData"
            role="button"
            :tabindex="node.exiting ? -1 : 0"
            class="diagram-node stage stage-card"
            :class="[
              'state-' + stageStatus(node.stageData).tone,
              { selected: !node.exiting && selected === 'stage:' + node.id, 'has-cursor': stageStatus(node.stageData).hasCursor, 'is-webgl': webglActive, 'is-orbit-pass': webglActive && orbitEnabled },
            ]"
            :style="{
              left: node.box.x + 'px',
              top: node.box.y + 'px',
              width: node.box.width + 'px',
              height: node.box.height + 'px',
              opacity: node.opacity !== undefined && node.opacity < 1 ? node.opacity : undefined,
              pointerEvents: node.exiting ? 'none' : undefined,
              '--stage-accent': node.color ?? '#2563eb',
            }"
            :aria-hidden="node.exiting ? 'true' : undefined"
            :aria-label="node.exiting ? undefined : '模块：' + node.label"
            :aria-pressed="node.exiting ? undefined : selected === 'stage:' + node.id"
            :data-node="node.exiting ? undefined : 'stage:' + node.id"
            :data-node-kind="node.exiting ? undefined : 'stage'"
            :data-stage-id="node.exiting ? undefined : node.id"
            :data-exiting-node="node.exiting ? node.key : undefined"
            @click="!node.exiting && emit('select', 'stage:' + node.id)"
            @dblclick.stop="!node.exiting && emit('toggle-stage', node.id)"
            @keydown.enter.self="!node.exiting && emit('select', 'stage:' + node.id)"
            @keydown.space.self.prevent="!node.exiting && emit('select', 'stage:' + node.id)">
            <span class="stage-stack-top">
              <span class="stage-badge">模块 · {{ node.stepCount }} 步</span>
              <button
                type="button"
                class="stage-icon-btn"
                :tabindex="node.exiting ? -1 : undefined"
                :data-stage-expand="node.exiting ? undefined : node.id"
                :aria-label="'展开模块：' + node.label"
                title="展开模块"
                @pointerdown.stop
                @click.stop="emit('toggle-stage', node.id)">
                <Maximize2 :size="13" aria-hidden="true" />
              </button>
            </span>

            <!-- Compact slice stack (visible in fallback, hidden behind WebGL 3D slices when active) -->
            <span class="stage-slices-body" :class="{ 'is-webgl-backing': webglActive }" aria-hidden="true">
              <span v-if="!webglActive && node.stagePreviews.length" class="stage-preview-grid" :class="{ 'is-single': node.stagePreviews.length === 1 }">
                <span v-for="previewItem in node.stagePreviews" :key="previewItem.id" class="stage-preview-cell"
                  @load.capture="onMediaLoad(previewItem.id, $event)" @error.capture="onMediaError(previewItem.id, $event)">
                  <PipelineDataView v-if="previewItem.node" compact :node="previewItem.node" :registry="registry" :store="store" :refs="refs" />
                  <PipelineMiniPreview v-else-if="previewItem.mini" :model="previewItem.mini" />
                </span>
              </span>
              <span v-else-if="webglActive && node.stagePreviews.some(p => p.node)" class="stage-hidden-loaders">
                <template v-for="previewItem in node.stagePreviews" :key="previewItem.id">
                  <span v-if="previewItem.node"
                    @load.capture="onMediaLoad(previewItem.id, $event)" @error.capture="onMediaError(previewItem.id, $event)">
                    <PipelineDataView compact :node="previewItem.node" :registry="registry" :store="store" :refs="refs" />
                  </span>
                </template>
              </span>
              <span v-else-if="!webglActive && node.compressed" class="compressed-strip">
                <span v-for="(slice, idx) in node.compressed.slices" :key="slice.id + ':' + idx"
                  class="compressed-slice"
                  :style="{
                    width: Math.max(7, Math.round(slice.thickness * 0.85)) + 'px',
                    height: Math.max(22, Math.round(slice.height * 0.56)) + 'px',
                    background: slice.fill,
                    borderColor: slice.border,
                  }">
                  <span v-if="slice.stripe" class="compressed-slice-stripe" :style="{ background: slice.stripe }"></span>
                </span>
              </span>
            </span>

            <span class="node-caption stage-caption">
              <span class="node-label">{{ node.label }}</span>
              <span class="node-status" role="status">
                <span class="status-dot" aria-hidden="true"></span>
                <span>{{ stageStatus(node.stageData).label }}</span>
                <span v-if="node.compressed?.dimLabel" class="shape-tag">{{ node.compressed.dimLabel }}</span>
              </span>
            </span>
          </div>

          <button
            v-else
            type="button"
            class="diagram-node"
            :class="[
              node.kind,
              'state-' + stateKind(state(node)),
              { selected: !node.exiting && selected === node.id, spatial: node.spatial, 'is-webgl': webglActive, 'is-orbit-pass': webglActive && orbitEnabled },
            ]"
            :style="{
              left: node.box.x + 'px',
              top: node.box.y + 'px',
              width: node.box.width + 'px',
              height: node.box.height + 'px',
              opacity: node.opacity !== undefined && node.opacity < 1 ? node.opacity : undefined,
              pointerEvents: node.exiting ? 'none' : undefined,
              '--node-color': node.color ?? node.metrics.style.border,
              '--body-center-y': (node.bodyCenterY * node.box.height / Math.max(1, node.height)) + 'px',
              '--caption-top': ((node.bodyCenterY + bodyHalfHeight(node.metrics)) * node.box.height / Math.max(1, node.height)) + 'px',
            }"
            :tabindex="node.exiting ? -1 : undefined"
            :aria-hidden="node.exiting ? 'true' : undefined"
            :aria-label="node.exiting ? undefined : node.label"
            :aria-pressed="node.exiting ? undefined : selected === node.id"
            :data-node="node.exiting ? undefined : node.id"
            :data-operation="node.exiting || node.kind !== 'operation' ? undefined : node.id"
            :data-exiting-node="node.exiting ? node.key : undefined"
            :data-role="node.metrics.style.role"
            @click="!node.exiting && emit('select', node.id)">
            <template v-if="node.kind === 'data'">
              <span
                class="slab-stage"
                :class="{ 'is-webgl-slot': webglActive }"
                :style="{ width: fallbackFaceWidth(node) + 'px', height: node.metrics.boxHeight + 'px' }"
                @load.capture="onMediaLoad(node.id, $event)"
                @error.capture="onMediaError(node.id, $event)">
                <span
                  class="slab-plate"
                  :class="{ 'is-oblique': node.spatial }"
                  :style="{
                    width: fallbackFaceWidth(node) + 'px',
                    height: node.metrics.boxHeight + 'px',
                    '--tensor-fill': node.metrics.style.fill,
                    '--tensor-border': node.metrics.style.border,
                  }">
                  <span class="slab-face" :class="{ 'has-media': node.hasLiveMedia }">
                    <PipelineDataView
                      v-if="node.thumbnail && refs[node.id]"
                      compact
                      :node="node.thumbnail"
                      :registry="registry"
                      :store="store"
                      :refs="refs"
                      @dimensions="onDimensions(node.id, $event)" />
                    <PipelineMiniPreview v-else-if="node.mini" :model="node.mini" />
                    <span v-else-if="node.icon" class="slab-glyph" :data-icon="node.icon">
                      <svg viewBox="0 0 24 24"><path :d="pipelineIconPaths[node.icon]" /></svg>
                    </span>
                  </span>
                </span>
              </span>
              <span class="node-caption">
                <span class="node-label">{{ node.label }}</span>
                <span class="node-status" role="status">
                  <span class="status-dot" aria-hidden="true"></span>
                  <span>{{ state(node) }}</span>
                  <span v-if="node.metrics.shapeLabel" class="shape-tag">{{ node.metrics.shapeLabel }}</span>
                </span>
              </span>
            </template>

            <template v-else>
              <span class="op-anchor-box" :class="{ 'is-webgl-slot': webglActive }">
                <span v-if="node.metrics.style.geometryKind === 'op-sphere'" class="op-sphere-badge" :data-op-role="node.metrics.style.role" aria-hidden="true">
                  {{ node.metrics.style.role === 'concat' ? '‖' : '+' }}
                </span>
                <span v-else class="op-badge" :data-op-icon="node.opIcon" aria-hidden="true">
                  <svg viewBox="0 0 24 24"><path :d="operationIconPaths[node.opIcon!]" /></svg>
                  <span class="status-dot status-dot--corner"></span>
                </span>
              </span>
              <span class="node-caption">
                <span class="node-label">{{ node.label }}</span>
                <span class="node-status" role="status">{{ state(node) }}</span>
              </span>
            </template>
          </button>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pipeline {
  position: relative;
  z-index: 0;
  isolation: isolate;
  min-width: 0;
  overflow: hidden;
  background: var(--color-panel);
}

.graph-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-line);
  background: color-mix(in srgb, var(--color-panel) 92%, var(--color-stage));
}

.control-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.control-group--view {
  margin-left: auto;
}

.graph-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--color-control);
  background: var(--color-panel);
  color: var(--color-text);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.graph-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 6%, #ffffff);
}

.graph-btn.is-active {
  border-color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 12%, #ffffff);
  color: var(--color-primary);
}

.graph-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.graph-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.diagram-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  min-width: 0;
  background: var(--color-bg);
}

.diagram-scroll.is-orbiting {
  cursor: grab;
}

.diagram-scroll.is-orbiting:active {
  cursor: grabbing;
}

.diagram-stage {
  position: relative;
  margin: 0 auto;
}

.diagram-stage.is-ready {
  animation: diagram-fade-in 180ms ease-out;
}

@keyframes diagram-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}

.diagram-error {
  position: absolute;
  top: 6px;
  left: 12px;
  z-index: 20;
  margin: 0;
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--color-surface, #fff);
  color: #b42318;
  font-size: 12px;
}

.pipeline-webgl {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}

.pipeline-webgl.is-interactive {
  pointer-events: auto;
}

.pipeline-webgl.is-hidden {
  display: none;
}

.diagram-edges {
  position: absolute;
  inset: 0;
  z-index: 5;
  overflow: visible;
  pointer-events: none;
}

.diagram-node {
  position: absolute;
  z-index: 12;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
  padding: 2px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: center;
  cursor: pointer;
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1), background-color 140ms ease;
}

.diagram-node:hover:not(.is-webgl) {
  background: rgb(255 255 255 / 42%);
}

.diagram-node.is-webgl.selected .node-caption {
  background: color-mix(in srgb, var(--color-primary) 12%, #ffffff);
  box-shadow: 0 0 0 1.5px var(--color-primary);
}

.diagram-node:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

.slab-stage {
  position: absolute;
  top: var(--body-center-y);
  left: 50%;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  justify-content: center;
  max-width: 100%;
  min-height: 0;
}

.slab-stage.is-webgl-slot {
  opacity: 0;
  pointer-events: none;
}

.diagram-node.state-error .slab-stage.is-webgl-slot {
  opacity: 1;
}

.slab-plate {
  position: relative;
  max-width: 100%;
  max-height: 100%;
  border-radius: 4px;
}

.slab-plate.is-oblique {
  transform: skewY(v-bind(faceAngle));
  box-shadow: 4px -3px 0 color-mix(in srgb, var(--tensor-fill, #fde6b4) 70%, #ffffff);
}

.slab-face {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: 4px;
  background: var(--tensor-fill, var(--color-panel));
  border: 1.5px solid var(--tensor-border, #a9b8ca);
  box-shadow: -3px 5px 12px rgb(24 32 44 / 10%);
}

.slab-face.has-media {
  background: transparent;
  padding: 0;
}

.diagram-node.selected .slab-face {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--wb-active-soft), -3px 6px 14px rgb(37 92 153 / 22%);
}

.diagram-node.state-error .slab-face {
  border-color: var(--wb-err-text, #9f2323);
  background: var(--wb-err-bg, #fdecec);
}

.slab-glyph {
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-muted);
}

.slab-glyph svg {
  width: 28px;
  height: 28px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.slab-face :deep(.data-view),
.slab-face :deep(figure) {
  display: block;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
}

.slab-face :deep(figcaption),
.slab-face :deep(.preview p) {
  display: none;
}

.slab-face :deep(.preview-image) {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  border: 0;
  background: transparent;
  border-radius: 0;
}

.slab-face :deep(.preview-image img) {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.op-anchor-box {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  min-height: 30px;
}

.diagram-node.operation .op-anchor-box {
  position: absolute;
  top: calc(var(--body-center-y) - 11px);
  left: 50%;
  width: 22px;
  height: 22px;
  min-height: 0;
  flex: none;
  transform: translateX(-50%);
}

.diagram-node.data .node-caption,
.diagram-node.operation .node-caption {
  position: absolute;
  top: var(--caption-top);
  left: 50%;
  transform: translateX(-50%);
  pointer-events: none;
}

.diagram-node.operation .node-caption {
  width: max-content;
  max-width: 72px;
}

.op-anchor-box.is-webgl-slot {
  opacity: 0;
  pointer-events: none;
}

.op-sphere-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #4ade80;
  border: 1.5px solid #15803d;
  color: #064e3b;
  font-size: 12px;
  font-weight: 800;
  box-shadow: 0 2px 6px rgb(21 128 61 / 22%);
}

.op-badge {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--node-color) 12%, #ffffff);
  border: 1.5px solid var(--node-color);
  color: color-mix(in srgb, var(--node-color) 75%, #18202c);
  box-shadow: 0 2px 6px rgb(24 32 44 / 8%);
}

.diagram-node.operation.selected .op-badge,
.diagram-node.operation.selected .op-sphere-badge {
  box-shadow: 0 0 0 2.5px var(--wb-active-soft), 0 0 0 4px var(--color-primary);
}

.op-badge svg {
  width: 13px;
  height: 13px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.node-caption {
  display: grid;
  gap: 1px;
  width: 100%;
  min-width: 0;
  padding: 1px 4px;
  border-radius: 5px;
  background: rgb(255 255 255 / 86%);
  backdrop-filter: blur(2px);
}

.node-label {
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.18;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow-wrap: anywhere;
}

.node-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 3px;
  font-size: 9.5px;
  line-height: 1.15;
  color: var(--color-muted);
}

.shape-tag {
  padding: 0 4px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-line) 55%, #ffffff);
  color: var(--color-text);
  font-family: var(--font-mono);
  font-size: 8.5px;
}

.status-dot {
  width: 5.5px;
  height: 5.5px;
  border-radius: 50%;
  background: var(--color-control);
  flex-shrink: 0;
}

.status-dot--corner {
  position: absolute;
  top: -3px;
  right: -3px;
  border: 1.5px solid var(--color-panel);
  width: 8px;
  height: 8px;
}

.state-ready .status-dot { background: #198754; }
.state-ready .node-status { color: var(--wb-done-text, #156649); }
.state-running .status-dot { background: var(--color-primary); }
.state-running .node-status { color: var(--color-primary-hover); }
.diagram-node.state-running .op-badge {
  animation: op-pulse 1.2s ease-in-out infinite;
}
@keyframes op-pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgb(37 92 153 / 36%); }
  50% { box-shadow: 0 0 0 6px rgb(37 92 153 / 0%); }
}
.state-next .status-dot { background: #c27803; }
.state-error .status-dot { background: #c53030; }
.state-error .node-status { color: var(--wb-err-text, #9f2323); }
.state-stale .status-dot { background: #b47b2b; }

.stage-box {
  position: absolute;
  z-index: 4;
  pointer-events: none;
  border-top: 1px solid color-mix(in srgb, var(--stage-accent) 30%, transparent);
}

.stage-box-header {
  position: relative;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  height: 24px;
  padding: 2px 8px 0 8px;
}

.stage-box-title {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.stage-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--stage-accent);
  flex-shrink: 0;
}

.stage-name {
  font-size: 11px;
  font-weight: 700;
  color: color-mix(in srgb, var(--stage-accent) 78%, #18202c);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stage-step-pill {
  font-size: 10px;
  font-weight: 600;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--stage-accent) 13%, #ffffff);
  color: color-mix(in srgb, var(--stage-accent) 82%, #18202c);
  white-space: nowrap;
}

.stage-icon-btn {
  position: relative;
  z-index: 15;
  pointer-events: auto;
  width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 5px;
  border: 1px solid color-mix(in srgb, var(--stage-accent) 32%, transparent);
  background: color-mix(in srgb, var(--stage-accent) 8%, #ffffff);
  color: color-mix(in srgb, var(--stage-accent) 82%, #18202c);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
}

.stage-icon-btn:hover {
  background: color-mix(in srgb, var(--stage-accent) 18%, #ffffff);
}

.stage-icon-btn:focus-visible {
  outline: 2px solid var(--stage-accent);
  outline-offset: 1px;
}

.diagram-node.stage-card {
  padding: 5px 6px 5px;
  gap: 4px;
  justify-content: space-between;
  border-radius: 10px;
  border: 2px solid var(--stage-accent);
  background: #ffffff;
  box-shadow:
    3px 3px 0 -1px color-mix(in srgb, var(--stage-accent) 14%, #ffffff),
    3px 3px 0 0 var(--stage-accent),
    0 5px 12px rgb(24 32 44 / 10%);
}

.diagram-node.stage-card.is-webgl {
  background: transparent;
  border: 1.5px solid color-mix(in srgb, var(--stage-accent) 70%, transparent);
  box-shadow: none;
}

.diagram-node.stage-card.selected {
  box-shadow:
    0 0 0 2.5px var(--wb-active-soft),
    0 0 0 4px var(--stage-accent);
}

.diagram-node.stage-card.has-cursor:not(.selected) {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--stage-accent) 36%, transparent);
}

.stage-stack-top {
  position: relative;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
}

.stage-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--stage-accent) 14%, #ffffff);
  color: color-mix(in srgb, var(--stage-accent) 88%, #18202c);
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1.3;
  white-space: nowrap;
}

.stage-slices-body {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  flex: 1;
  min-height: 32px;
  overflow: hidden;
}

.stage-slices-body.is-webgl-backing {
  position: relative;
}

.stage-hidden-loaders {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
}

.compressed-strip, .stage-preview-grid { transform: skewY(v-bind(faceAngle)); }

.compressed-strip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.compressed-slice {
  position: relative;
  border: 1px solid;
  border-radius: 2px;
  box-shadow: 2px -2px 0 rgb(255 255 255 / 70%);
  overflow: hidden;
}

.compressed-slice-stripe {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 3px;
}

.stage-preview-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 2px;
  width: 100%;
  height: 48px;
}

.stage-preview-grid.is-single {
  grid-template-columns: minmax(0, 1fr);
}

.stage-preview-cell {
  overflow: hidden;
  border-radius: 3px;
  background: var(--color-stage);
}

.stage-preview-cell :deep(.data-view),
.stage-preview-cell :deep(figure),
.stage-preview-cell :deep(.preview-image),
.stage-preview-cell :deep(img) {
  width: 100%;
  height: 100%;
  margin: 0;
  object-fit: cover;
}

.stage-preview-cell :deep(figcaption),
.stage-preview-cell :deep(.preview p) {
  display: none;
}

.stage-caption {
  gap: 1px;
}

.diagram-node.is-orbit-pass {
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .diagram-stage.is-ready { animation: none; }
  .diagram-node, .op-badge, .graph-btn, .stage-icon-btn {
    transition: none;
    animation: none;
  }
}

:global(html[data-reduced-motion]) .diagram-stage.is-ready,
:global(html[data-reduced-motion]) .diagram-node,
:global(html[data-reduced-motion]) .op-badge,
:global(html[data-reduced-motion]) .graph-btn,
:global(html[data-reduced-motion]) .stage-icon-btn {
  transition: none;
  animation: none;
}
</style>
