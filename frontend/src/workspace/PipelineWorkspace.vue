<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import PipelineWorkspaceSession from './PipelineWorkspaceSession.vue'
import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps>()
const selection = shallowRef<{ algorithmId: string; categoryId?: string }>()
watch(() => [props.algorithmId, props.categoryId], () => { selection.value = undefined })
const active = computed(() => selection.value ?? { algorithmId: props.algorithmId, categoryId: props.categoryId })
const version = computed(() => active.value.algorithmId === props.algorithmId ? props.version : undefined)
const context = computed(() => JSON.stringify([active.value.categoryId, active.value.algorithmId, version.value, props.executorId]))
</script>

<template>
  <PipelineWorkspaceSession :key="context" v-bind="{ ...props, ...active }" :version="version"
    @algorithm="selection = $event" />
</template>
