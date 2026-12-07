<script setup lang="ts">
import { computed, type Component } from 'vue'
import type { DataStore } from '../../core/data/store'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { ExplainerConfig } from '../../core/schema/presentation'

const props = defineProps<{
  config: ExplainerConfig
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  parameters: Readonly<Record<string, unknown>>
}>()
const registration = computed(() => props.registry.explainers.get(props.config.explainerId))
const bindings = computed(() => ({
  inputs: Object.fromEntries(Object.entries(props.config.bindings.inputs ?? {}).map(([key, id]) => [key, props.refs[id]])),
  outputs: Object.fromEntries(Object.entries(props.config.bindings.outputs ?? {}).map(([key, id]) => [key, props.refs[id]])),
  parameters: Object.fromEntries(Object.entries(props.config.bindings.parameters ?? {}).map(([key, id]) =>
    [key, props.parameters[id]])),
}))
</script>

<template>
  <component v-if="registration" :is="registration.component" :config="config" :bindings="bindings" :store="store" />
</template>
