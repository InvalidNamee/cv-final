<script setup lang="ts">
import { computed, type Component } from 'vue'
import { renderToString } from 'katex'
import Slider from 'primevue/slider'
import SelectButton from 'primevue/selectbutton'
import { formatTemplate, type ParameterField } from '../core/pipeline/parameters'
import type { DataStore } from '../core/data/store'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { PipelineProjection } from '../core/pipeline/projection'
import type { DataRef } from '../core/schema/data'
import type { DataNode } from '../core/schema/pipeline'
import PipelineExplainer from './PipelineExplainer.vue'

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
  return Array.isArray(choices) && choices.length >= 2 && choices.length <= 4 ? choices.map(value => ({ value, label: String(value) })) : undefined
}
function range(field: ParameterField) {
  const { min, max, step, integer } = field.spec.constraints ?? {}
  return field.spec.type === 'number' && typeof min === 'number' && typeof max === 'number'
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
      <label :id="fieldId(field) + '-label'" :for="fieldId(field)" class="small">{{ field.spec.label }}</label>
      <SelectButton v-if="smallChoices(field)" :model-value="read(field)" :options="smallChoices(field)" option-label="label" option-value="value" :allow-empty="false"
        :aria-labelledby="fieldId(field) + '-label'" @update:model-value="$emit('change', field, $event)" />
      <template v-else>
        <Slider v-if="range(field)" v-bind="range(field)" :aria-label="field.spec.label + '滑动条'"
          :model-value="Number(read(field))" @update:model-value="$emit('change', field, $event)" />
        <component :is="field.spec.control && registry.controls.get(field.spec.control.controlId)?.component"
          :input-id="fieldId(field)" :spec="field.spec" :model-value="read(field)"
          @update:model-value="$emit('change', field, $event)" />
      </template>
    </div>
    <p v-if="hint && (fields.length || invalid)" class="small" :class="invalid ? 'invalid' : 'muted'">{{ hint }}</p>
    <p v-if="step?.presentation.description" class="small muted">{{ step.presentation.description }}</p>
    <PipelineExplainer v-for="explainer in step?.explainers ?? []" :key="explainer.explainerId"
      :config="explainer" :registry="registry" :store="store" :refs="refs" :parameters="values" />
    <figure v-for="formula in step?.presentation.formulas ?? []" :key="formula.label" class="formula">
      <figcaption class="small muted">{{ formula.label }}</figcaption>
      <div v-html="renderToString(formatTemplate(formula.latex, values), { throwOnError: false })"></div>
    </figure>
    <div v-for="code in step?.presentation.codeTemplates ?? []" :key="code.label" class="code">
      <h3 class="small">{{ code.label }}</h3>
      <pre><code>{{ formatTemplate(code.source, values) }}</code></pre>
    </div>
  </div>
</template>

<style scoped>
.inspector-fields, .field { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: var(--space-2); }
.field { gap: var(--space-2); }
.field, .operation-title { border-inline-start: 3px solid var(--operation-color, transparent); padding-inline-start: var(--space-2); }
.field :deep(.p-slider) { margin: 3px 7px; --p-slider-range-background: var(--operation-color); }
.field :deep(.p-selectbutton) { flex-wrap: wrap; }
.field :deep(.p-inputnumber-input) { width: 100%; }
.invalid { color: var(--color-primary-hover); }
.formula, .code pre { overflow: auto; }
.code pre { margin: 0; padding: var(--space-2); background: var(--color-stage); }
</style>
