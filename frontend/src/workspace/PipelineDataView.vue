<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import type { DataStore } from '../core/data/store'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { DataRef } from '../core/schema/data'
import type { DataNode } from '../core/schema/pipeline'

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
const selected = ref<string>()
watch(() => props.node, () => { selected.value = undefined })
const config = computed(() => props.node.renderers.find(renderer =>
  renderer.rendererId === (selected.value ?? props.node.defaultRenderer)) ?? props.node.renderers[0])
const renderer = computed(() => config.value && props.registry.renderers.get(config.value.rendererId))
const bindings = computed(() => config.value?.bindings
  ? Object.fromEntries(Object.entries(config.value.bindings).map(([name, id]) => [name, props.refs[id]]))
  : { image: props.refs[props.node.id] })
</script>

<template>
  <div v-if="renderer && config" class="data-view">
    <label v-if="!compact && node.renderers.length > 1" class="small muted">
      显示方式
      <select :value="config.rendererId" @change="selected = ($event.target as HTMLSelectElement).value">
        <option v-for="option in node.renderers" :key="option.rendererId" :value="option.rendererId">
          {{ registry.renderers.get(option.rendererId)?.definition.name }}
        </option>
      </select>
    </label>
    <component :is="renderer.component" :label="config.label ?? node.label" :config="config"
      :bindings="bindings" :store="store" :empty="empty" :compact="compact" :ready="!!refs[node.id]" :parameters="parameterValues"
      :provenance="provenance ?? (showProvenance ? { actual: '实际产物', 'teaching-preview': '基于本次产物的讲解', illustration: '原理示意' }[config.source] : undefined)" />
  </div>
  <p v-else class="small muted">{{ empty ?? (refs[node.id] ? '数据已就绪' : '运行后查看') }}</p>
</template>

<style scoped>
.data-view { display: grid; gap: var(--space-2); min-width: 0; }
</style>
