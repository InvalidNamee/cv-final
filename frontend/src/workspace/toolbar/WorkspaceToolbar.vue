<script setup lang="ts">
import { ref } from 'vue'
import { Play, RotateCcw, StepForward } from 'lucide-vue-next'
import Button from 'primevue/button'
import Toolbar from 'primevue/toolbar'

defineProps<{
  running: boolean
  ready: boolean
  hasNextStep: boolean
  nextStepLabel?: string
  hasParameters: boolean
  hasDatabase: boolean
  narrow: boolean
  executorLabel?: string
}>()

const emit = defineEmits<{
  'open-media': []
  'run-all': []
  'run-step': []
  'reset-parameters': []
  'open-cache': []
  'open-drawer': [which: 'library' | 'inspector']
}>()

const sampleButton = ref<HTMLElement>()
const cacheButton = ref<HTMLElement>()

defineExpose({
  focusSampleButton: () => sampleButton.value?.querySelector('button')?.focus(),
  focusCacheButton: () => cacheButton.value?.querySelector('button')?.focus(),
})
</script>

<template>
  <Toolbar class="work-toolbar" aria-label="实验工具条">
    <template #start>
      <span ref="sampleButton"><Button label="选择素材" size="small" outlined @click="emit('open-media')" /></span>
      <Button label="运行全部" size="small" :loading="running" :disabled="!ready" @click="emit('run-all')">
        <template v-if="!running" #icon><Play :size="14" aria-hidden="true" /></template>
      </Button>
      <Button label="单步运行" size="small" outlined :disabled="!ready || !hasNextStep"
        :title="nextStepLabel ? '下一步：' + nextStepLabel : undefined" @click="emit('run-step')">
        <template #icon><StepForward :size="14" aria-hidden="true" /></template>
      </Button>
      <Button label="重置参数" size="small" text :disabled="!hasParameters" @click="emit('reset-parameters')">
        <template #icon><RotateCcw :size="14" aria-hidden="true" /></template>
      </Button>
    </template>
    <template #end>
      <span v-if="hasDatabase" ref="cacheButton"><Button label="缓存管理" size="small" text @click="emit('open-cache')" /></span>
      <Button v-if="narrow" label="算法" size="small" text @click="emit('open-drawer', 'library')" />
      <Button v-if="narrow" label="全局控件" size="small" text @click="emit('open-drawer', 'inspector')" />
      <span class="muted small">{{ executorLabel }}</span>
    </template>
  </Toolbar>
</template>

<style scoped>
.work-toolbar { grid-area: toolbar; padding: var(--space-2); }
.work-toolbar :deep(.p-toolbar-start), .work-toolbar :deep(.p-toolbar-end) { flex-wrap: wrap; gap: var(--space-2); }
</style>
