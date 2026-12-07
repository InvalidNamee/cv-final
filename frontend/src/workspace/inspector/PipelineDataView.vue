<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { DataNode } from '../../core/schema/pipeline'
import SelectButton from 'primevue/selectbutton'

const props = defineProps<{
  node: DataNode
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  provenance?: string
  showProvenance?: boolean
  empty?: string
  compact?: boolean
  parameterValues?: Readonly<Record<string, unknown>>
}>()
defineEmits<{ dimensions: [size: { width: number; height: number }] }>()
const selected = ref<string>()
watch(() => props.node, () => { selected.value = undefined })
const config = computed(() => props.node.renderers.find(renderer =>
  renderer.rendererId === (selected.value ?? props.node.defaultRenderer)) ?? props.node.renderers[0])
const renderer = computed(() => config.value && props.registry.renderers.get(config.value.rendererId))
const choices = computed(() => props.node.renderers.map(renderer => ({
  value: renderer.rendererId,
  label: props.registry.renderers.get(renderer.rendererId)?.definition.name ?? renderer.rendererId,
})))
function selectView(value: string | null) {
  if (value && props.node.renderers.some(renderer => renderer.rendererId === value)) selected.value = value
}
const bindings = computed(() => config.value?.bindings
  ? Object.fromEntries(Object.entries(config.value.bindings).map(([name, id]) => [name, props.refs[id]]))
  : { image: props.refs[props.node.id] })
</script>

<template>
  <div v-if="renderer && config" class="data-view">
    <SelectButton v-if="!compact && choices.length > 1" aria-label="显示方式"
      :model-value="config.rendererId" :options="choices" option-label="label" option-value="value"
      :allow-empty="false" @update:model-value="selectView" />
    <component :is="renderer.component" :label="config.label ?? node.label" :config="config"
      :bindings="bindings" :store="store" :empty="empty" :compact="compact" :ready="!!refs[node.id]" :parameters="parameterValues"
      :provenance="provenance ?? (showProvenance ? { actual: '实际产物', 'teaching-preview': '基于本次产物的讲解', illustration: '原理示意' }[config.source] : undefined)"
      @dimensions="$emit('dimensions', $event)" />
  </div>
  <p v-else class="small muted">{{ empty ?? (refs[node.id] ? '数据已就绪' : '运行后查看') }}</p>
</template>

<style scoped>
.data-view { display: grid; gap: var(--space-2); min-width: 0; align-content: start; }
.data-view :deep(.p-selectbutton) { display: flex; flex-wrap: wrap; }
.data-view :deep(.p-togglebutton) { flex: 0 1 auto; min-width: 0; }
</style>
