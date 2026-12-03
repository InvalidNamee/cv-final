<script setup lang="ts">
import { computed } from 'vue'
import PipelineWorkspaceSession from './PipelineWorkspaceSession.vue'
import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps>()
const context = computed(() => JSON.stringify([props.categoryId, props.algorithmId, props.version, props.executorId]))
</script>

<template>
  <PipelineWorkspaceSession :key="context" v-bind="props" />
</template>
