<script setup lang="ts">
import { computed, type Component } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { PipelineProjection } from '../../core/pipeline/projection'
import type { ParameterField } from '../../core/parameters/parameter-store'
import type { Algorithm } from '../../core/schema/pipeline'
import type { DataRef } from '../../core/schema/data'
import OperationInspector from '../inspector/OperationInspector.vue'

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
  selectedOperationId?: string
  selectedOperationIds?: readonly string[]
  hint?: string
  invalid?: boolean
}>()
defineEmits<{ change: [field: ParameterField, value: unknown] }>()
const activeOperationIds = computed(() => {
  if (props.selectedOperationIds?.length) return new Set(props.selectedOperationIds)
  return props.selectedOperationId ? new Set([props.selectedOperationId]) : new Set<string>()
})
function visible(field: ParameterField) {
  void props.revision
  const rule = field.spec.visibleWhen
  if (!rule) return true
  const reference = props.fields.find(item => item.spec.id === rule.parameterId)
  return !reference || props.read(reference) === rule.equals
}
const visibleFields = computed(() => props.fields.filter(visible))
const globals = computed(() => visibleFields.value.filter(field => !field.operationId))
const groups = computed(() => (props.projection?.graph ?? []).map(operation => ({
  operation, fields: visibleFields.value.filter(field => field.operationId === operation.id),
})).filter(group => group.fields.length))
const sharedTargets = computed(() => Object.entries(props.algorithm?.parameterBindings ?? {}).flatMap(([id, targets]) => {
  if (targets.length < 2) return []
  const label = props.fields.find(field => !field.operationId && field.spec.id === id)?.spec.label ?? id
  return [label + '：' + targets.map(target => props.projection?.graph.find(operation => operation.id === target.operationNodeId)?.label ?? target.operationNodeId).join('、')]
}))
</script>

<template>
  <div class="global-controls" aria-label="全局控件">
    <section v-if="globals.length" class="parameter-group parameter-group--first" aria-label="共享参数">
      <h2 class="small group-heading">全局参数</h2>
      <OperationInspector :fields="globals" :read="read" :field-id="fieldId" :values="{ revision }"
        :registry="registry" :store="store" :refs="refs" @change="(field, value) => $emit('change', field, value)" />
      <p v-for="target in sharedTargets" :key="target" class="small muted shared-note">{{ target }}</p>
    </section>
    <section v-for="(group, index) in groups" :key="group.operation.id"
      :data-operation="group.operation.id"
      class="parameter-group"
      :class="{ 'parameter-group--first': !globals.length && index === 0, 'is-active': activeOperationIds.has(group.operation.id) }"
      :aria-label="group.operation.label">
      <OperationInspector :operation="group.operation" :fields="group.fields" :read="read" :field-id="fieldId" :values="{ revision }"
        :registry="registry" :store="store" :refs="refs" @change="(field, value) => $emit('change', field, value)" />
    </section>
    <p v-if="!visibleFields.length" class="small muted">本实验使用固定设置。</p>
    <p v-if="hint && (visibleFields.length || invalid)" class="small" :class="invalid ? 'invalid' : 'muted'">{{ hint }}</p>
  </div>
</template>

<style scoped>
.global-controls, .parameter-group { display: grid; gap: var(--space-2); min-width: 0; }
.parameter-group {
  padding-block-start: var(--space-2);
  border-block-start: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  transition: background-color 160ms ease, box-shadow 160ms ease;
}
.parameter-group.is-active {
  background: color-mix(in srgb, var(--wb-active-soft) 55%, transparent);
  padding: var(--space-2);
  box-shadow: inset 3px 0 0 var(--wb-active-border);
}
.parameter-group--first { padding-block-start: 0; border-block-start: 0; }
.group-heading { font-weight: 600; color: var(--color-muted); }
.shared-note { line-height: 1.4; }
.invalid { color: var(--color-primary-hover); }
</style>
