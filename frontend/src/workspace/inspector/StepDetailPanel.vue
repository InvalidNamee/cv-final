<script setup lang="ts">
import type { Component } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { PipelineProjection, ProjectedStage } from '../../core/pipeline/projection'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { OperationState } from '../../core/schema/execution'
import type { DataNode } from '../../core/schema/pipeline'
import PipelineDataView from './PipelineDataView.vue'
import StepExplanation from './StepExplanation.vue'

const props = defineProps<{
  projection?: PipelineProjection
  selectedData?: DataNode
  selectedStep?: PipelineProjection['steps'][number]
  selectedStage?: ProjectedStage
  states?: Readonly<Record<string, OperationState>>
  statusLabels?: Readonly<Record<string, string>>
  cursor?: string
  detailNodes: readonly { port: string; data: DataNode }[]
  values: Readonly<Record<string, unknown>>
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
}>()

const emit = defineEmits<{
  'select-stage-step': [stageId: string, operationId: string]
  'expand-stage': [stageId: string]
}>()

function stageStepStatus(opId: string) {
  if (props.statusLabels?.[opId]) return { label: props.statusLabels[opId], tone: 'idle' }
  const st = props.states?.[opId]?.status
  if (st === 'succeeded') return { label: '已完成', tone: 'ready' }
  if (st === 'running') return { label: '运行中', tone: 'running' }
  if (st === 'failed' || st === 'cancelled') return { label: '失败', tone: 'error' }
  if (props.cursor === opId) return { label: '下一步', tone: 'next' }
  return { label: '待运行', tone: 'idle' }
}

function opLabel(opId: string) {
  return props.projection?.graph.find(op => op.id === opId)?.label ?? opId
}
</script>

<template>
  <section v-if="selectedStage || selectedStep || detailNodes.length || projection" class="panel step-detail" aria-label="步骤详情">
    <template v-if="selectedStage">
      <div class="stage-summary" :data-stage-summary="selectedStage.id" :style="{ '--stage-accent': selectedStage.color }">
        <div class="stage-summary-head">
          <div class="stage-summary-title">
            <span class="stage-summary-badge">模块 · {{ selectedStage.operationNodeIds.length }} 步</span>
            <h2 class="section-title">{{ selectedStage.name }}</h2>
          </div>
          <button
            type="button"
            class="stage-expand-action"
            data-expand-from-detail
            @click="emit('expand-stage', selectedStage.id)">展开模块</button>
        </div>
        <p v-if="selectedStage.description" class="small muted stage-summary-desc">{{ selectedStage.description }}</p>
        <div class="stage-step-list" data-stage-steps aria-label="模块包含步骤">
          <button
            v-for="opId in selectedStage.operationNodeIds"
            :key="opId"
            type="button"
            class="stage-step-btn"
            :class="'tone-' + stageStepStatus(opId).tone"
            :data-stage-step="opId"
            @click="emit('select-stage-step', selectedStage.id, opId)">
            <span class="stage-step-name">{{ opLabel(opId) }}</span>
            <span class="stage-step-status">{{ stageStepStatus(opId).label }}</span>
          </button>
        </div>
      </div>
    </template>
    <template v-else>
      <h2 v-if="selectedData || !selectedStep" class="section-title">{{ selectedData?.label ?? '步骤详情' }}</h2>
      <StepExplanation :step="selectedStep" :values="values" :registry="registry" :store="store" :refs="refs" />
    </template>

    <div v-if="detailNodes.length || $slots.visualization" class="visual-section" aria-label="可视化">
      <h3 v-if="!selectedStage" class="wb-detail-heading">可视化</h3>
      <slot name="visualization" />
      <div v-if="detailNodes.length" class="detail-images">
        <div v-for="entry in detailNodes" :key="entry.port + ':' + entry.data.id" class="detail-entry">
          <p class="small muted detail-port-label">{{ entry.port }}</p>
          <PipelineDataView :node="entry.data" :registry="registry" :store="store" :refs="refs" show-provenance
            :parameter-values="values"
            :empty="projection?.producers[entry.data.id] ? '待运行 · ' + projection?.graph.find(op => op.id === projection?.producers[entry.data.id])?.label : undefined" />
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.step-detail { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); padding: var(--space-3); min-width: 0; }
.visual-section { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); min-width: 0; }
.detail-images { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); align-items: start; min-width: 0; --preview-height: clamp(100px, 24dvh, 240px); }
.detail-images > div { min-width: 0; }
.detail-entry { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1); }
.detail-port-label { margin: 0; }
.stage-summary { display: grid; gap: var(--space-2); }
.stage-summary-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
.stage-summary-title { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); min-width: 0; }
.stage-summary-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--stage-accent) 14%, #ffffff);
  color: color-mix(in srgb, var(--stage-accent) 88%, #18202c);
  font-size: 11px;
  font-weight: 700;
}
.stage-expand-action {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--stage-accent) 55%, var(--color-control));
  background: color-mix(in srgb, var(--stage-accent) 8%, #ffffff);
  color: color-mix(in srgb, var(--stage-accent) 88%, #18202c);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.stage-expand-action:hover {
  background: color-mix(in srgb, var(--stage-accent) 16%, #ffffff);
}
.stage-summary-desc { margin: 0; line-height: 1.5; }
.stage-step-list { display: flex; flex-wrap: wrap; gap: 6px; }
.stage-step-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 8px;
  border: 1px solid var(--color-line);
  background: var(--color-stage);
  color: var(--color-text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.stage-step-btn:hover {
  border-color: var(--stage-accent);
  background: color-mix(in srgb, var(--stage-accent) 7%, #ffffff);
}
.stage-step-status { font-size: 11px; color: var(--color-muted); }
.stage-step-btn.tone-ready .stage-step-status { color: var(--wb-done-text, #156649); }
.stage-step-btn.tone-next { border-color: #c27803; }
.stage-step-btn.tone-next .stage-step-status { color: #b45309; }
.stage-step-btn.tone-error .stage-step-status { color: var(--wb-err-text, #9f2323); }
@media (max-width: 800px) {
  .detail-images { grid-template-columns: minmax(0, 1fr); }
}
</style>
