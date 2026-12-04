<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useId, watch, watchEffect, type Component } from 'vue'
import type { DataStore } from '../core/data/store'
import type { PipelineProjection } from '../core/pipeline/projection'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { DataRef } from '../core/schema/data'
import type { OperationState } from '../core/schema/execution'
import type { DataNode } from '../core/schema/pipeline'
import PipelineDataView from './PipelineDataView.vue'
import { fitPipeline, layoutPipeline, zoomPipeline, type CanvasNode, type Point } from './pipelineCanvas'
import { pipelineIcon, pipelineIconPaths } from './pipelineIcons'
import { matrix } from './artifactValues'

const props = defineProps<{
  projection: PipelineProjection
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  selected?: string
  cursor?: string
  states?: Record<string, OperationState>
}>()
const emit = defineEmits<{ select: [id: string] }>()
const markerId = 'pipeline-arrow-' + useId().replace(/[^a-zA-Z0-9-]/g, '')
const layout = computed(() => layoutPipeline(props.projection))
const viewport = ref<HTMLElement>()
const size = reactive({ width: 800, height: 450 })
const view = reactive({ x: 0, y: 0, scale: 1 })
const autoFit = ref(true)
const fitted = computed(() => fitPipeline(layout.value, size))
const minScale = computed(() => Math.min(0.25, fitted.value.scale))
const transform = computed(() => `translate(${view.x}px, ${view.y}px) scale(${view.scale})`)
const points = new Map<number, Point>()
const dragging = ref(false)
const space = ref(false)
const seenData = ref(new Set<string>())
const seenOperations = ref(new Set<string>())
let ignoreClickUntil = 0
let moved = false
let observer: ResizeObserver | undefined

function reset() {
  Object.assign(view, fitPipeline(layout.value, size))
  autoFit.value = true
}
function measure() {
  const rect = viewport.value?.getBoundingClientRect()
  if (rect?.width && rect.height) Object.assign(size, { width: rect.width, height: rect.height })
  if (autoFit.value) reset()
}
reset()
watch(() => layout.value.signature, () => {
  seenData.value = new Set()
  seenOperations.value = new Set()
  autoFit.value = true
  reset()
}, { flush: 'post' })
watchEffect(() => {
  const data = new Set(seenData.value)
  const operations = new Set(seenOperations.value)
  for (const id of Object.keys(props.refs)) data.add(id)
  for (const [id, state] of Object.entries(props.states ?? {})) if (state.status === 'succeeded') operations.add(id)
  if (data.size !== seenData.value.size) seenData.value = data
  if (operations.size !== seenOperations.value.size) seenOperations.value = operations
})
onMounted(() => {
  measure()
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure)
    if (viewport.value) observer.observe(viewport.value)
  }
  window.addEventListener('resize', measure)
  window.addEventListener('keyup', releaseSpace)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', measure)
  window.removeEventListener('keyup', releaseSpace)
  points.clear()
})

function thumbnail(node: DataNode) {
  const renderer = node.renderers.find(renderer => renderer.source === 'actual'
    && props.registry.renderers.get(renderer.rendererId)?.definition.component === 'ImageRenderer')
  return renderer ? { ...node, defaultRenderer: renderer.rendererId, renderers: [renderer] } : undefined
}
const canvasNodes = computed(() => layout.value.nodes.map(node => ({
  ...node, thumbnail: node.data ? thumbnail(node.data) : undefined,
  icon: node.data ? pipelineIcon(node.data) : undefined,
})))
function state(node: CanvasNode) {
  const producer = node.kind === 'data' ? props.projection.producers[node.id] : node.id
  const operation = producer ? props.states?.[producer] : undefined
  if (operation?.status === 'failed') return '失败'
  if (operation?.status === 'cancelled') return '已取消'
  if (operation?.status === 'running') return '运行中'
  if (node.kind === 'data') {
    const ref = props.refs[node.id]
    if (ref) {
      const artifact = props.store.read(ref)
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
function selectNode(id: string) {
  if (Date.now() >= ignoreClickUntil) emit('select', id)
}
function zoom(scale: number, anchor: Point = { x: size.width / 2, y: size.height / 2 }) {
  Object.assign(view, zoomPipeline(view, Math.max(minScale.value, Math.min(2, scale)), anchor))
  autoFit.value = false
}
function relative(event: { clientX: number; clientY: number }): Point {
  const rect = viewport.value!.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}
function pointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  const control = (event.target as Element).closest('button, input, select, a')
  if (control && event.pointerType !== 'touch' && !space.value) return
  points.set(event.pointerId, relative(event))
  // A touch tap on a node must keep its normal click target. Capture only background or actual drags.
  if (!control || space.value) viewport.value?.setPointerCapture?.(event.pointerId)
  dragging.value = true
  moved = false
}
function pointerMove(event: PointerEvent) {
  const previous = points.get(event.pointerId)
  if (!previous) return
  const current = relative(event)
  const before = [...points.values()]
  points.set(event.pointerId, current)
  const after = [...points.values()]
  if (Math.hypot(current.x - previous.x, current.y - previous.y) > 1) moved = true
  if (moved) viewport.value?.setPointerCapture?.(event.pointerId)
  if (after.length === 2) {
    const midpoint = (pair: Point[]) => ({ x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 })
    const distance = (pair: Point[]) => Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y)
    const oldMid = midpoint(before)
    const newMid = midpoint(after)
    if (distance(before) > 0) zoom(view.scale * distance(after) / distance(before), oldMid)
    view.x += newMid.x - oldMid.x
    view.y += newMid.y - oldMid.y
  } else if (after.length === 1) {
    view.x += current.x - previous.x
    view.y += current.y - previous.y
    autoFit.value = false
  }
}
function pointerUp(event: PointerEvent) {
  if (!points.delete(event.pointerId)) return
  viewport.value?.releasePointerCapture?.(event.pointerId)
  dragging.value = points.size > 0
  if (moved) ignoreClickUntil = Date.now() + 150
}
function releaseSpace(event: KeyboardEvent) { if (event.code === 'Space') space.value = false }
function keyDown(event: KeyboardEvent) {
  // Node buttons retain their native Enter/Space activation; canvas shortcuts apply only to its own focus.
  if (event.target !== viewport.value) return
  if (event.code === 'Space') { space.value = true; event.preventDefault(); return }
  const delta: Record<string, Point> = {
    ArrowLeft: { x: 40, y: 0 }, ArrowRight: { x: -40, y: 0 }, ArrowUp: { x: 0, y: 40 }, ArrowDown: { x: 0, y: -40 },
  }
  const pan = delta[event.key]
  if (pan) { view.x += pan.x; view.y += pan.y; autoFit.value = false }
  else if (event.key === '+' || event.key === '=') zoom(view.scale * 1.2)
  else if (event.key === '-') zoom(view.scale / 1.2)
  else if (event.key === '0' || event.key.toLowerCase() === 'f') reset()
  else return
  event.preventDefault()
}
</script>

<template>
  <section class="panel pipeline" aria-label="处理流程">
    <div class="canvas-tools" aria-label="流程视图控件">
      <button type="button" aria-label="缩小流程" :disabled="view.scale <= minScale" @click="zoom(view.scale / 1.2)">−</button>
      <output aria-live="polite" aria-label="流程缩放比例">{{ Math.round(view.scale * 100) }}%</output>
      <button type="button" aria-label="放大流程" :disabled="view.scale >= 2" @click="zoom(view.scale * 1.2)">+</button>
      <button type="button" @click="reset">适应全部</button>
      <button type="button" @click="reset">复位视图</button>
      <span class="canvas-hint muted">拖动空白平移 · 滚轮缩放</span>
    </div>
    <div ref="viewport" class="canvas-viewport" :class="{ dragging, 'space-pan': space }" tabindex="0"
      role="group" aria-label="Pipeline 画布，方向键平移，加减号缩放，0 复位" @keydown="keyDown"
      @blur="space = false" @pointerdown="pointerDown" @pointermove="pointerMove" @pointerup="pointerUp" @pointercancel="pointerUp"
      @wheel.prevent="zoom(view.scale * Math.exp(-$event.deltaY * 0.0015), relative($event))">
      <div class="canvas-surface" :style="{ width: layout.width + 'px', height: layout.height + 'px', transform }"
        :data-scale="view.scale" :data-offset-x="view.x" :data-offset-y="view.y">
        <svg class="canvas-edges" :width="layout.width" :height="layout.height" aria-label="实际数据连线">
          <defs><marker :id="markerId" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
          </marker></defs>
          <g v-for="edge in layout.edges" :key="edge.id" :data-from="edge.from" :data-to="edge.to" :data-port="edge.port">
            <path :d="edge.path" fill="none" :stroke="edge.color" stroke-width="1.6" :marker-end="'url(#' + markerId + ')'" vector-effect="non-scaling-stroke" />
            <title>{{ edge.from }} → {{ edge.to }} · {{ edge.port }}</title>
          </g>
        </svg>
        <button v-for="node in canvasNodes" :key="node.key" type="button" class="canvas-node"
          :class="[node.kind, { selected: selected === node.id }]"
          :style="{ left: node.x + 'px', top: node.y + 'px', width: node.width + 'px', height: node.height + 'px', '--node-color': node.color ?? '#64766f' }"
          :aria-label="node.label" :aria-pressed="selected === node.id" :data-node="node.id"
          :data-operation="node.kind === 'operation' ? node.id : undefined" @click="selectNode(node.id)">
          <span class="node-title">{{ node.label }}</span>
          <template v-if="node.kind === 'operation'">
            <span class="node-kind muted">操作</span>
            <span class="node-ports">
              <span class="input-ports"><span v-for="port in node.inputs" :key="port">{{ port }}</span></span>
              <span class="output-ports"><span v-for="port in node.outputs" :key="port">{{ port }}</span></span>
            </span>
          </template>
          <template v-else>
            <PipelineDataView v-if="node.thumbnail && refs[node.id]" compact :node="node.thumbnail" :registry="registry" :store="store" :refs="refs" />
            <span v-else class="semantic-summary" :data-icon="node.icon">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="pipelineIconPaths[node.icon!]" /></svg>
              <span class="node-kind muted">{{ node.data?.schema.type }}</span>
            </span>
          </template>
          <span class="node-state" role="status">{{ state(node) }}</span>
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pipeline { min-width: 0; overflow: hidden; }
.canvas-tools { display: flex; align-items: center; flex-wrap: wrap; gap: .35rem; padding: .65rem .75rem; border-bottom: 1px solid var(--color-line, #ddd6ca); }
.canvas-tools button { font: inherit; color: inherit; background: var(--color-panel, #fffdf8); border: 1px solid var(--color-line, #ddd6ca); border-radius: 5px; padding: .3rem .5rem; cursor: pointer; }
.canvas-tools button:disabled { opacity: .45; cursor: default; }
.canvas-tools output { min-width: 3.5em; text-align: center; font-variant-numeric: tabular-nums; font-size: .8rem; }
.canvas-hint { margin-left: auto; font-size: .72rem; }
.canvas-viewport { position: relative; height: clamp(320px, 50dvh, 640px); min-width: 0; overflow: hidden; touch-action: none; cursor: grab; isolation: isolate;
  background: radial-gradient(circle, #c5c0b2 1px, transparent 1px) 0 0 / 20px 20px, var(--color-stage, #efeae0); }
.canvas-viewport.dragging { cursor: grabbing; }
.canvas-viewport.space-pan * { cursor: grab; }
.canvas-surface { position: absolute; top: 0; left: 0; transform-origin: 0 0; will-change: transform; }
.canvas-edges { position: absolute; inset: 0; overflow: visible; pointer-events: none; }
.canvas-node { position: absolute; display: flex; flex-direction: column; align-items: stretch; gap: 5px; padding: 12px;
  font: inherit; color: var(--color-text, #292622); text-align: left; background: var(--color-panel, #fffdf8); border: 1px solid var(--node-color); border-radius: 9px;
  box-shadow: 5px 6px 0 color-mix(in srgb, var(--node-color) 17%, #eee9df), 8px 11px 15px #29262218; cursor: pointer; }
.canvas-node.operation { border-top: 4px solid var(--node-color); }
.canvas-node.selected { outline: 3px solid var(--color-primary, #a34c33); outline-offset: 3px; }
.canvas-node:focus-visible, .canvas-tools button:focus-visible, .canvas-viewport:focus-visible { outline: 3px solid var(--color-primary, #a34c33); outline-offset: -3px; }
.node-title { font-size: 12px; line-height: 1.35; font-weight: 650; min-height: 16px; overflow-wrap: anywhere; }
.node-kind { font-size: 10px; }
.node-state { margin-top: auto; font-size: 10px; color: var(--color-muted, #666057); }
.node-ports { position: absolute; top: 56px; left: 0; right: 0; display: flex; justify-content: space-between; gap: 8px; font-size: 9px; line-height: 18px; }
.input-ports, .output-ports { display: grid; max-width: 48%; }
.input-ports > span, .output-ports > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.input-ports > span { padding-left: 8px; border-left: 3px solid var(--node-color); }
.output-ports > span { padding-right: 8px; text-align: right; border-right: 3px solid var(--node-color); }
.semantic-summary { display: flex; flex: 1; align-items: center; justify-content: center; gap: 10px; color: #64766f; }
.semantic-summary svg { width: 40px; height: 40px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
.canvas-node :deep(.data-view) { flex: 1; min-height: 0; }
.canvas-node :deep(figure) { margin: 0; gap: 0; }
.canvas-node :deep(figcaption), .canvas-node :deep(.preview p) { display: none; }
.canvas-node :deep(.preview-image) { height: 84px; min-height: 0; border-radius: 4px; }
.canvas-node :deep(.preview-image span) { font-size: 10px; }
@media (max-width: 600px) { .canvas-hint { width: 100%; margin-left: 0; } }
@media (prefers-reduced-motion: reduce) { .canvas-surface, .canvas-node { transition: none; animation: none; } }
</style>
