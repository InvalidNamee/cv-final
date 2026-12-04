<script setup lang="ts">
import { computed, type Component } from 'vue'
import type { DataStore } from '../core/data/store'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { PipelineProjection } from '../core/pipeline/projection'
import type { ParameterField } from '../core/pipeline/parameters'
import type { Algorithm } from '../core/schema/pipeline'
import type { DataRef } from '../core/schema/data'
import OperationInspector from './OperationInspector.vue'

const props = defineProps<{
  algorithm?: Algorithm
  projection?: PipelineProjection
  fields: readonly ParameterField[]
  read: (field: ParameterField) => unknown
  fieldId: (field: ParameterField) => string
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  revision?: number
  executorLabel?: string
  hint?: string
  invalid?: boolean
}>()
defineEmits<{ change: [field: ParameterField, value: unknown] }>()
const globals = computed(() => props.fields.filter(field => !field.operationId))
const groups = computed(() => (props.projection?.graph ?? []).map(operation => ({
  operation, fields: props.fields.filter(field => field.operationId === operation.id),
})).filter(group => group.fields.length))
const sharedTargets = computed(() => Object.entries(props.algorithm?.parameterBindings ?? {}).flatMap(([id, targets]) => {
  if (targets.length < 2) return []
  const label = props.fields.find(field => !field.operationId && field.spec.id === id)?.spec.label ?? id
  return [label + '：' + targets.map(target => props.projection?.graph.find(operation => operation.id === target.operationNodeId)?.label ?? target.operationNodeId).join('、')]
}))
</script>

<template>
  <div class="global-controls" aria-label="全局简介与控件">
    <h2 class="section-title">{{ algorithm?.name ?? '实验简介' }}</h2>
    <p class="small muted">{{ algorithm?.description }}</p>
    <p class="small muted">执行环境 · {{ executorLabel ?? '浏览器 CPU' }}</p>
    <p class="small muted">输入 · 图像或视频静态帧</p>
    <p v-if="algorithm?.pipeline.outputNodeIds.length" class="small muted">输出 · {{ algorithm.pipeline.outputNodeIds.map(id => algorithm?.pipeline.dataNodes.find(node => node.id === id)?.label ?? id).join('、') }}</p>
    <section v-if="globals.length" class="parameter-group" aria-label="共享参数">
      <h3 class="small">全局参数</h3>
      <OperationInspector :fields="globals" :read="read" :field-id="fieldId" :values="{ revision }"
        :registry="registry" :store="store" :refs="refs" @change="(field, value) => $emit('change', field, value)" />
      <p v-for="target in sharedTargets" :key="target" class="small muted">{{ target }}</p>
    </section>
    <section v-for="group in groups" :key="group.operation.id" class="parameter-group" :aria-label="group.operation.label">
      <OperationInspector :operation="group.operation" :fields="group.fields" :read="read" :field-id="fieldId" :values="{ revision }"
        :registry="registry" :store="store" :refs="refs" @change="(field, value) => $emit('change', field, value)" />
    </section>
    <p v-if="!fields.length" class="small muted">本实验使用固定设置。</p>
    <p v-if="hint && (fields.length || invalid)" class="small" :class="{ invalid }">{{ hint }}</p>
  </div>
</template>

<style scoped>
.global-controls, .parameter-group { display: grid; gap: var(--space-3); min-width: 0; }
.parameter-group { padding-block-start: var(--space-3); border-block-start: 1px solid var(--color-line); }
.invalid { color: var(--color-primary-hover); }
</style>
