<script setup lang="ts">
import { computed, nextTick, reactive, ref, useId, watch, watchEffect, type Component } from 'vue'
import { Maximize2, Minimize2 } from 'lucide-vue-next'
import type { DataStore } from '../../core/data/store'
import type { PipelineProjection, ProjectedStage } from '../../core/pipeline/projection'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { OperationState } from '../../core/schema/execution'
import type { DataNode } from '../../core/schema/pipeline'
import PipelineDataView from '../inspector/PipelineDataView.vue'
import PipelineMiniPreview from './PipelineMiniPreview.vue'
import StageThumbnail from './StageThumbnail.vue'
import { buildMiniPreview } from './miniPreview'
import { layoutPipeline, type CanvasNode } from './pipelineCanvas'
import { operationIcon, operationIconPaths, pipelineIcon, pipelineIconPaths } from './pipelineIcons'
import { matrix } from '../../renderers/shared/artifactValues'

const props = defineProps<{
  projection: PipelineProjection
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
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
const markerId = 'pipeline-arrow-' + useId().replace(/[^a-zA-Z0-9-]/g, '')
const layout = computed(() => layoutPipeline(props.projection, props.collapsedStages))
const collapsibleStages = computed(() => props.projection.stages.filter(stage => stage.collapsible))
const hasCollapsibleStages = computed(() => collapsibleStages.value.length > 0)
const collapsedCount = computed(() => collapsibleStages.value.filter(s => props.collapsedStages?.has(s.id)).length)
const allExpanded = computed(() => collapsedCount.value === 0)
const allCollapsed = computed(() => collapsibleStages.value.length > 0 && collapsedCount.value === collapsibleStages.value.length)
const seenData = ref(new Set<string>())
const seenOperations = ref(new Set<string>())
const measuredSizes = reactive<Record<string, { width: number; height: number }>>({})

watch(() => layout.value.signature, () => {
  seenData.value = new Set()
  seenOperations.value = new Set()
  for (const key of Object.keys(measuredSizes)) delete measuredSizes[key]
})

watch(() => props.refs, (next, prev) => {
  for (const key of Object.keys(measuredSizes)) {
    if (next[key] !== prev?.[key]) delete measuredSizes[key]
  }
})

watch(() => props.selected, async id => {
  if (!id) return
  await nextTick()
  const el = scrollRef.value?.querySelector(`[data-node="${id}"]`) as HTMLElement | null
  if (!el || typeof el.scrollIntoView !== 'function') return
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
})

watchEffect(() => {
  const data = new Set(seenData.value)
  const operations = new Set(seenOperations.value)
  for (const id of Object.keys(props.refs)) data.add(id)
  for (const [id, state] of Object.entries(props.states ?? {})) if (state.status === 'succeeded') operations.add(id)
  if (data.size !== seenData.value.size) seenData.value = data
  if (operations.size !== seenOperations.value.size) seenOperations.value = operations
})

function onDimensions(id: string, size: { width: number; height: number }) {
  measuredSizes[id] = size
}

function thumbnail(node: DataNode) {
  const renderer = node.renderers.find(renderer => renderer.source === 'actual'
    && props.registry.renderers.get(renderer.rendererId)?.definition.component === 'ImageRenderer')
  return renderer ? { ...node, defaultRenderer: renderer.rendererId, renderers: [renderer] } : undefined
}

function isSpatialData(node?: DataNode) {
  const type = node?.schema.type
  return type === 'image' || type === 'gradient' || type === 'kernel' || type === 'labels'
    || type === 'matrix' || type === 'descriptor' || type === 'keypoints'
}

const inputBounds = computed(() => {
  for (const input of props.projection.inputs) {
    const measured = measuredSizes[input.id]
    if (measured) return measured
    const ref = props.refs[input.id]
    if (!ref) continue
    const data = props.store.read(ref)
    const w = typeof data.metadata?.width === 'number' ? data.metadata.width : undefined
    const h = typeof data.metadata?.height === 'number' ? data.metadata.height : undefined
    if (w && h) return { width: w, height: h }
    const mat = matrix(data)
    if (mat && mat.cols > 0 && mat.rows > 0) return { width: mat.cols, height: mat.rows }
  }
  return undefined
})

function aspectDimensions(nodeId: string, spatial: boolean, icon?: string) {
  if (icon === 'hist' || icon === 'curve') return { width: 92, height: 74 }
  if (icon === 'points' && inputBounds.value) {
    const r = Math.max(0.65, Math.min(1.65, inputBounds.value.width / inputBounds.value.height))
    return r >= 1 ? { width: 96, height: Math.round(96 / r) } : { width: Math.round(92 * r), height: 92 }
  }
  const measured = measuredSizes[nodeId]
  let ratio: number | undefined
  if (measured && measured.width > 0 && measured.height > 0) {
    ratio = measured.width / measured.height
  } else {
    const ref = props.refs[nodeId]
    if (ref) {
      const artifact = props.store.read(ref)
      const mw = typeof artifact.metadata?.width === 'number' ? artifact.metadata.width : undefined
      const mh = typeof artifact.metadata?.height === 'number' ? artifact.metadata.height : undefined
      if (mw && mh) ratio = mw / mh
      else {
        const mat = matrix(artifact)
        if (mat && mat.cols > 1 && mat.rows > 1) ratio = mat.cols / mat.rows
      }
    }
  }
  if (!ratio) return spatial ? { width: 96, height: 72 } : { width: 90, height: 74 }
  if (ratio >= 1) {
    const baseWidth = ratio >= 1.5 ? 112 : 96
    const height = Math.max(56, Math.min(100, Math.round(baseWidth / ratio)))
    return { width: baseWidth, height }
  }
  const height = 100
  return { width: Math.max(56, Math.min(96, Math.round(height * ratio))), height }
}

const canvasNodes = computed(() => layout.value.nodes.map(node => {
  const thumb = node.data ? thumbnail(node.data) : undefined
  const icon = node.data ? pipelineIcon(node.data) : undefined
  const spatial = node.kind === 'data' && isSpatialData(node.data)
  const ref = props.refs[node.id]
  const artifact = ref ? props.store.read(ref) : undefined
  const mini = node.kind === 'data' && !thumb && icon ? buildMiniPreview(icon, artifact, inputBounds.value) : undefined
  const size = aspectDimensions(node.id, spatial, icon)
  return {
    ...node,
    thumbnail: thumb,
    icon,
    mini,
    opIcon: node.kind === 'operation' ? operationIcon(node.id, node.stage, node.label) : undefined,
    spatial,
    slabSize: size,
    hasLiveMedia: !!(thumb && ref) || !!mini,
  }
}))

function stageStatus(stage: ProjectedStage) {
  const ops = stage.operationNodeIds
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
  const hasCursor = !!props.cursor && ops.includes(props.cursor)
  if (failed) return { label: `失败 ${done}/${total}`, tone: 'error', hasCursor }
  if (running) return { label: `运行中 ${done}/${total}`, tone: 'running', hasCursor }
  if (total > 0 && done === total) return { label: `已完成 ${done}/${total}`, tone: 'ready', hasCursor }
  if (done > 0 || hasCursor) return { label: `${done}/${total}`, tone: 'next', hasCursor }
  return { label: '待运行', tone: 'idle', hasCursor }
}

function state(node: CanvasNode) {
  if (node.kind === 'stage' && node.stageData) {
    return stageStatus(node.stageData).label
  }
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

function stateKind(label: string) {
  if (label === '已就绪' || label === '有效空结果' || label.startsWith('已完成')) return 'ready'
  if (label.startsWith('运行中')) return 'running'
  if (label.startsWith('失败') || label === '已取消') return 'error'
  if (label === '下一步' || /^\d+\/\d+$/.test(label)) return 'next'
  if (label === '已失效') return 'stale'
  return 'idle'
}
</script>

<template>
  <section class="panel pipeline" aria-label="处理流程">
    <div v-if="hasCollapsibleStages" class="stage-controls" aria-label="模块折叠控制">
      <button
        type="button"
        class="stage-batch-btn"
        data-stage-action="expand-all"
        :disabled="allExpanded"
        @click="emit('expand-all')">全部展开</button>
      <button
        type="button"
        class="stage-batch-btn"
        data-stage-action="collapse-all"
        :disabled="allCollapsed"
        @click="emit('collapse-all')">全部收起</button>
    </div>

    <div ref="scrollRef" class="diagram-scroll" role="group" aria-label="算法流程图">
      <div class="diagram-stage" :style="{ width: layout.width + 'px', height: layout.height + 'px' }">
        <div
          v-for="box in layout.stageBoxes"
          :key="'box:' + box.id"
          class="stage-box"
          :data-stage-box="box.id"
          :style="{
            left: box.x + 'px',
            top: box.y + 'px',
            width: box.width + 'px',
            height: box.height + 'px',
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
              :data-stage-collapse="box.id"
              :aria-label="'收起模块：' + box.name"
              title="收起模块"
              @click.stop="emit('toggle-stage', box.id)">
              <Minimize2 :size="13" aria-hidden="true" />
            </button>
          </div>
        </div>

        <svg class="diagram-edges" :width="layout.width" :height="layout.height" aria-label="实际数据连线">
          <defs>
            <marker :id="markerId" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>
          <g v-for="edge in layout.edges" :key="edge.id" :data-from="edge.from" :data-to="edge.to" :data-port="edge.port">
            <path :d="edge.path" fill="none" :stroke="edge.color" stroke-width="1.65" stroke-opacity="0.82"
              stroke-linejoin="round" stroke-linecap="round" :marker-end="'url(#' + markerId + ')'" />
            <title>{{ edge.from }} → {{ edge.to }} · {{ edge.port }}</title>
          </g>
        </svg>

        <template v-for="node in canvasNodes" :key="node.key">
          <div
            v-if="node.kind === 'stage' && node.stageData"
            role="button"
            tabindex="0"
            class="diagram-node stage stage-card"
            :class="[
              'state-' + stageStatus(node.stageData).tone,
              { selected: selected === 'stage:' + node.id, 'has-cursor': stageStatus(node.stageData).hasCursor },
            ]"
            :style="{
              left: node.x + 'px',
              top: node.y + 'px',
              width: node.width + 'px',
              height: node.height + 'px',
              zIndex: node.zIndex,
              '--stage-accent': node.color ?? '#2563eb',
            }"
            :aria-label="'模块：' + node.label"
            :aria-pressed="selected === 'stage:' + node.id"
            :data-node="'stage:' + node.id"
            data-node-kind="stage"
            :data-stage-id="node.id"
            @click="emit('select', 'stage:' + node.id)"
            @dblclick.stop="emit('toggle-stage', node.id)"
            @keydown.enter.self="emit('select', 'stage:' + node.id)"
            @keydown.space.self.prevent="emit('select', 'stage:' + node.id)">
            <span class="stage-stack-top">
              <span class="stage-badge">模块 · {{ node.stepCount }} 步</span>
              <button
                type="button"
                class="stage-icon-btn"
                :data-stage-expand="node.id"
                :aria-label="'展开模块：' + node.label"
                title="展开模块"
                @click.stop="emit('toggle-stage', node.id)">
                <Maximize2 :size="13" aria-hidden="true" />
              </button>
            </span>
            <StageThumbnail
              :stage="node.stageData"
              :projection="projection"
              :registry="registry"
              :store="store"
              :refs="refs" />
            <span class="node-caption stage-caption">
              <span class="node-label">{{ node.label }}</span>
              <span class="node-status" role="status">
                <span class="status-dot" aria-hidden="true"></span>
                <span>{{ stageStatus(node.stageData).label }}</span>
              </span>
            </span>
          </div>

          <button
            v-else
            type="button"
            class="diagram-node"
            :class="[node.kind, 'state-' + stateKind(state(node)), { selected: selected === node.id, spatial: node.spatial }]"
            :style="{
              left: node.x + 'px',
              top: node.y + 'px',
              width: node.width + 'px',
              height: node.height + 'px',
              zIndex: node.zIndex,
              '--node-color': node.color ?? '#255c99',
            }"
            :aria-label="node.label"
            :aria-pressed="selected === node.id"
            :data-node="node.id"
            :data-operation="node.kind === 'operation' ? node.id : undefined"
            @click="emit('select', node.id)">
            <template v-if="node.kind === 'data'">
              <span class="slab-stage" aria-hidden="true">
                <span class="slab-plate" :class="{ 'is-oblique': node.spatial }"
                  :style="{ width: node.slabSize.width + 'px', height: node.slabSize.height + 'px' }">
                  <span class="slab-side"></span>
                  <span class="slab-face" :class="{ 'has-media': node.hasLiveMedia }">
                    <PipelineDataView v-if="node.thumbnail && refs[node.id]" compact :node="node.thumbnail"
                      :registry="registry" :store="store" :refs="refs" @dimensions="onDimensions(node.id, $event)" />
                    <PipelineMiniPreview v-else-if="node.mini" :model="node.mini" />
                    <span v-else class="slab-glyph" :data-icon="node.icon">
                      <svg viewBox="0 0 24 24"><path :d="pipelineIconPaths[node.icon!]" /></svg>
                    </span>
                  </span>
                </span>
              </span>
              <span class="node-caption">
                <span class="node-label">{{ node.label }}</span>
                <span class="node-status" role="status">
                  <span class="status-dot" aria-hidden="true"></span>
                  <span>{{ state(node) }}</span>
                </span>
              </span>
            </template>

            <template v-else>
              <span class="op-badge" :data-op-icon="node.opIcon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path :d="operationIconPaths[node.opIcon!]" /></svg>
                <span class="status-dot status-dot--corner"></span>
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

.diagram-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  min-width: 0;
  background:
    radial-gradient(circle, rgb(148 163 184 / 24%) 1px, transparent 1px) 0 0 / 18px 18px,
    var(--color-stage);
}

.diagram-stage {
  position: relative;
  margin: 0 auto;
}

.diagram-edges {
  position: absolute;
  inset: 0;
  z-index: 20;
  overflow: visible;
  pointer-events: none;
}

.diagram-node {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: 2px 1px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: center;
  cursor: pointer;
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1), background-color 150ms ease;
}

.diagram-node:hover {
  background: rgb(255 255 255 / 42%);
}

.diagram-node:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}

/* Browser-plane axes: image plane x=0 rotated CCW around vertical +z axis with clear perspective */
.slab-stage {
  width: 88px;
  height: 100px;
  display: flex;
  align-items: center;
  justify-content: center;
  perspective: 540px;
}

.slab-plate {
  position: relative;
  transform-style: preserve-3d;
  transform: rotateY(14deg);
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 200ms ease;
}

.slab-plate.is-oblique {
  transform: rotateY(42deg);
}

.diagram-node:hover .slab-plate.is-oblique,
.diagram-node.selected .slab-plate.is-oblique {
  transform: rotateY(20deg) translateY(-2px);
}

.diagram-node:hover .slab-plate:not(.is-oblique),
.diagram-node.selected .slab-plate:not(.is-oblique) {
  transform: rotateY(4deg) translateY(-2px);
}

.slab-face {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  border-radius: 5px;
  background: var(--color-panel);
  border: 1.5px solid var(--wb-slab-border, #a9b8ca);
  box-shadow: -6px 8px 16px rgb(24 32 44 / 13%);
}

.slab-face.has-media {
  background: transparent;
  padding: 0;
}

.slab-side {
  position: absolute;
  top: 1px;
  left: -5px;
  width: 5px;
  height: calc(100% - 2px);
  border-radius: 3px 0 0 3px;
  background: var(--wb-slab-side, #cdd7e4);
  border: 1px solid var(--wb-slab-border, #a9b8ca);
  border-right: 0;
}

.diagram-node.selected .slab-face {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 2px var(--wb-active-soft), -6px 10px 18px rgb(37 92 153 / 22%);
}

.diagram-node.state-ready .slab-face {
  border-color: color-mix(in srgb, var(--node-color) 65%, var(--wb-slab-border, #a9b8ca));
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
  width: 32px;
  height: 32px;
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

/* Compact operation node badge */
.op-badge {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--node-color) 12%, #ffffff);
  border: 1.5px solid var(--node-color);
  color: color-mix(in srgb, var(--node-color) 75%, #18202c);
  box-shadow: 0 2px 6px rgb(24 32 44 / 8%);
  transition: transform 160ms ease, box-shadow 160ms ease, background-color 160ms ease;
}

.diagram-node.operation:hover .op-badge {
  transform: translateY(-1px);
  box-shadow: 0 4px 10px rgb(24 32 44 / 12%);
}

.diagram-node.operation.selected .op-badge {
  background: color-mix(in srgb, var(--node-color) 20%, #ffffff);
  box-shadow: 0 0 0 2.5px var(--wb-active-soft), 0 0 0 4px var(--color-primary);
}

.op-badge svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Readable front-facing caption & status */
.node-caption {
  display: grid;
  gap: 1px;
  width: 100%;
  min-width: 0;
}

.node-label {
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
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
  gap: 3px;
  font-size: 9.5px;
  line-height: 1.15;
  color: var(--color-muted);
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

.stage-controls {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--color-line);
  background: color-mix(in srgb, var(--color-panel) 92%, var(--color-stage));
}

.stage-batch-btn {
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid var(--color-control);
  background: var(--color-panel);
  color: var(--color-text);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease;
}

.stage-batch-btn:hover:not(:disabled) {
  border-color: var(--color-primary);
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 6%, #ffffff);
}

.stage-batch-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.stage-box {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  border-radius: 12px;
  border: 1.5px dashed color-mix(in srgb, var(--stage-accent) 62%, transparent);
  background: color-mix(in srgb, var(--stage-accent) 4.5%, #ffffff);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--stage-accent) 8%, transparent);
  transition: border-color 180ms ease, background-color 180ms ease;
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
  pointer-events: auto;
  width: 20px;
  height: 20px;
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
  transition: background-color 140ms ease, transform 140ms ease;
}

.stage-icon-btn:hover {
  background: color-mix(in srgb, var(--stage-accent) 18%, #ffffff);
}

.stage-icon-btn:focus-visible {
  outline: 2px solid var(--stage-accent);
  outline-offset: 1px;
}

/* Collapsed stacked module card */
.diagram-node.stage-card {
  position: absolute;
  padding: 5px 6px 5px;
  gap: 4px;
  justify-content: space-between;
  border-radius: 10px;
  border: 2px solid var(--stage-accent);
  background: #ffffff;
  box-shadow:
    3px 3px 0 -1px color-mix(in srgb, var(--stage-accent) 14%, #ffffff),
    3px 3px 0 0 var(--stage-accent),
    6px 6px 0 -1px color-mix(in srgb, var(--stage-accent) 8%, #ffffff),
    6px 6px 0 0 color-mix(in srgb, var(--stage-accent) 55%, transparent),
    0 6px 14px rgb(24 32 44 / 12%);
  transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease;
}

.diagram-node.stage-card:hover {
  background: #ffffff;
  transform: translateY(-2px);
}

.diagram-node.stage-card.selected {
  box-shadow:
    0 0 0 2.5px var(--wb-active-soft),
    0 0 0 4.5px var(--stage-accent),
    3px 3px 0 0 var(--stage-accent),
    6px 6px 0 0 color-mix(in srgb, var(--stage-accent) 55%, transparent);
}

.diagram-node.stage-card.has-cursor:not(.selected) {
  box-shadow:
    0 0 0 2px color-mix(in srgb, var(--stage-accent) 32%, transparent),
    3px 3px 0 0 var(--stage-accent),
    6px 6px 0 0 color-mix(in srgb, var(--stage-accent) 55%, transparent);
}

.stage-stack-top {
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

.stage-caption {
  gap: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .diagram-node, .slab-plate, .op-badge, .stage-box, .stage-card, .stage-batch-btn, .stage-icon-btn {
    transition: none;
    animation: none;
  }
}
</style>
