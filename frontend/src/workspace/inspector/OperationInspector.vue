<script setup lang="ts">
import { computed, type Component } from 'vue'
import Slider from 'primevue/slider'
import SelectButton from 'primevue/selectbutton'
import { type ParameterField } from '../../core/parameters/parameter-store'
import type { DataStore } from '../../core/data/store'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { PipelineProjection } from '../../core/pipeline/projection'
import type { DataRef } from '../../core/schema/data'
import type { DataNode } from '../../core/schema/pipeline'

const props = defineProps<{
  operation?: PipelineProjection['graph'][number]
  data?: DataNode
  step?: PipelineProjection['steps'][number]
  fields: readonly ParameterField[]
  read: (field: ParameterField) => unknown
  fieldId: (field: ParameterField) => string
  values: Readonly<Record<string, unknown>>
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  hint?: string
  invalid?: boolean
}>()
defineEmits<{ change: [field: ParameterField, value: unknown] }>()

const metadata = computed(() => {
  const ref = props.data && props.refs[props.data.id]
  return ref ? props.store.read(ref).metadata : undefined
})
function smallChoices(field: ParameterField) {
  const choices = field.spec.constraints?.choices
  return Array.isArray(choices) && choices.length >= 2 && choices.length <= 6 ? choices.map(value => ({ value, label: String(value) })) : undefined
}
function range(field: ParameterField) {
  const { min, max, step, integer } = field.spec.constraints ?? {}
  return field.spec.control?.options?.mode !== 'input' && field.spec.type === 'number'
    && typeof min === 'number' && typeof max === 'number'
    ? { min, max, step: typeof step === 'number' ? step : integer ? 1 : (max - min) / 100 } : undefined
}
</script>

<template>
  <div class="inspector-fields" :style="{ '--operation-color': operation?.color }">
    <h2 v-if="operation || data" class="section-title operation-title">{{ data?.label ?? operation?.label }}</h2>
    <p v-if="data" class="small muted">{{ data.schema.dtype ?? data.schema.type }}
      <template v-if="metadata?.width && metadata?.height"> · {{ metadata.width }} × {{ metadata.height }}</template>
    </p>
    <div v-for="field in fields" :key="fieldId(field)" class="field" :data-operation="operation?.id">
      <template v-if="smallChoices(field)">
        <label :id="fieldId(field) + '-label'" :for="fieldId(field)" class="small field-label">{{ field.spec.label }}</label>
        <SelectButton :model-value="read(field)" :options="smallChoices(field)" option-label="label" option-value="value" :allow-empty="false"
          :aria-labelledby="fieldId(field) + '-label'" @update:model-value="$emit('change', field, $event)" />
      </template>
      <template v-else-if="range(field)">
        <div class="field-header">
          <label :id="fieldId(field) + '-label'" :for="fieldId(field)" class="small field-label">{{ field.spec.label }}</label>
          <component :is="field.spec.control && registry.controls.get(field.spec.control.controlId)?.component"
            :input-id="fieldId(field)" :spec="field.spec" :model-value="read(field)" compact
            @update:model-value="$emit('change', field, $event)" />
        </div>
        <Slider v-bind="range(field)" :aria-label="field.spec.label + '滑动条'"
          :model-value="Number(read(field))" @update:model-value="$emit('change', field, $event)" />
      </template>
      <template v-else>
        <label :id="fieldId(field) + '-label'" :for="fieldId(field)" class="small field-label">{{ field.spec.label }}</label>
        <component :is="field.spec.control && registry.controls.get(field.spec.control.controlId)?.component"
          :input-id="fieldId(field)" :spec="field.spec" :model-value="read(field)"
          @update:model-value="$emit('change', field, $event)" />
      </template>
      <p v-if="field.spec.description" class="small muted field-desc">{{ field.spec.description }}</p>
    </div>
    <p v-if="hint && (fields.length || invalid)" class="small" :class="invalid ? 'invalid' : 'muted'">{{ hint }}</p>
  </div>
</template>

<style scoped>
.inspector-fields, .field { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 0.35rem; }
.field { gap: 0.3rem; }
.field-header { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; min-width: 0; }
.field-label { min-width: 0; line-height: 1.3; }
.field-desc { margin: 0; line-height: 1.45; font-size: 0.78rem; }
.field, .operation-title { border-inline-start: 3px solid var(--operation-color, transparent); padding-inline-start: var(--space-2); }
.field :deep(.p-slider) { margin: 2px 6px 4px; --p-slider-range-background: var(--operation-color); }
.field :deep(.p-selectbutton) { display: flex; flex-wrap: wrap; gap: 0.2rem; }
.field :deep(.p-selectbutton .p-togglebutton) { padding: 0.22rem 0.5rem; font-size: 0.78rem; }
.field-header :deep(.p-inputnumber) { width: 4.9rem; flex-shrink: 0; }
.field-header :deep(.p-inputnumber-input) {
  width: 100%;
  padding: 0.22rem 0.42rem;
  font-size: 0.8125rem;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.field > :deep(.p-inputnumber-input),
.field :deep(.p-select) { width: 100%; }
.invalid { color: var(--color-primary-hover); }
</style>
