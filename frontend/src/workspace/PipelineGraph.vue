<script setup lang="ts">
import Button from 'primevue/button'
import type { Component } from 'vue'
import type { DataStore } from '../core/data/store'
import type { PipelineProjection } from '../core/pipeline/projection'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { DataRef } from '../core/schema/data'
import type { OperationState } from '../core/schema/execution'
import PipelineDataView from './PipelineDataView.vue'

defineProps<{
  projection: PipelineProjection
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  selected?: string
  cursor?: string
  states?: Record<string, OperationState>
}>()
defineEmits<{ select: [id: string] }>()
</script>

<template>
  <nav class="panel pipeline" aria-label="处理流程">
    <ol>
      <li class="flow-segment">
        <div v-for="node in projection.inputs" :key="node.id" class="thumbnail">
          <PipelineDataView compact :node="node" :registry="registry" :store="store" :refs="refs" />
          <Button text size="small" :label="node.label" :aria-pressed="selected === node.id" @click="$emit('select', node.id)" />
        </div>
      </li>
      <li v-for="(operation, index) in projection.graph" :key="operation.id" class="flow-segment">
        <span v-if="operation.inputs.some(input => index === 0
          ? !projection.producers[input.data.id] : projection.producers[input.data.id] === projection.graph[index - 1].id)"
          aria-hidden="true" class="muted">→</span>
        <div class="operation-item" :style="{ '--operation-color': operation.color }">
          <Button size="small" outlined :label="operation.label" :aria-pressed="selected === operation.id"
            :data-operation="operation.id" @click="$emit('select', operation.id)" />
          <small v-if="cursor === operation.id" class="muted">下一步</small>
          <small v-else-if="states?.[operation.id]?.status === 'succeeded'" class="muted">已就绪</small>
        </div>
        <span v-if="operation.outputs.length" aria-hidden="true" class="muted">→</span>
        <div class="operation-outputs">
          <div v-for="{ data } in operation.outputs.filter(item => item.data.renderers.length)" :key="data.id" class="thumbnail">
            <PipelineDataView compact :node="data" :registry="registry" :store="store" :refs="refs" />
            <Button text size="small" :label="data.label" :aria-pressed="selected === data.id" @click="$emit('select', data.id)" />
          </div>
          <Button v-for="{ data } in operation.outputs.filter(item => !item.data.renderers.length)" :key="data.id"
            text size="small" :label="data.label" :aria-pressed="selected === data.id" @click="$emit('select', data.id)" />
        </div>
      </li>
    </ol>
  </nav>
</template>

<style scoped>
.pipeline { padding: var(--space-2); overflow-x: auto; min-width: 0; }
ol { display: flex; align-items: center; gap: var(--space-2); width: max-content; list-style: none; margin: 0; padding: 0; }
.flow-segment, .operation-outputs { display: flex; align-items: center; gap: var(--space-1); }
.operation-outputs { flex-wrap: wrap; max-width: 114px; }
.operation-item { display: grid; justify-items: start; }
.operation-item button { border-inline-start: 3px solid var(--operation-color); }
.operation-item small { align-self: start; }
.thumbnail { position: relative; width: 72px; --preview-height: 46px; }
.thumbnail :deep(figcaption), .thumbnail :deep(.preview p) { display: none; }
.thumbnail :deep(.preview-image span) { font-size: 11px; }
.thumbnail button { width: 100%; padding: 2px; font-size: 11px; }
.thumbnail button::before { content: ''; position: absolute; inset: 0; }
button[aria-pressed="true"] { background: var(--color-primary-soft); }
</style>
