<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import Button from 'primevue/button'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { ArtifactCodec, SavedRun } from '../core/execution/runJournal'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import HistoricalRunView from './HistoricalRunView.vue'

const props = defineProps<{
  records: readonly SavedRun[]
  latestId?: string
  hasCurrent: boolean
  registry: RuntimeRegistry<Component>
  database: ExperimentDatabase
  codec: ArtifactCodec
}>()
const emit = defineEmits<{ compare: [value?: { first: SavedRun | 'current'; second: SavedRun }] }>()

const picked = ref<string>()
const compareId = ref('')
const stepIndex = ref(-1)
const selected = computed(() => props.records.find(run => run.id === (picked.value ?? props.latestId))
  ?? props.records[0])
const comparable = computed(() => props.records.filter(run => run.id !== selected.value?.id && run.status === 'succeeded'))
watch(() => [selected.value?.id, props.latestId], () => {
  if (props.latestId !== selected.value?.id && !picked.value) compareId.value = ''
  stepIndex.value = -1
})
watch(() => props.latestId, () => { picked.value = undefined })
watch(() => [compareId.value, props.hasCurrent, selected.value] as const, ([id, hasCurrent, run]) => {
  if (!id || run?.status !== 'succeeded') {
    emit('compare')
    return
  }
  if (id === 'current' && hasCurrent) emit('compare', { first: 'current', second: run })
  else {
    const other = comparable.value.find(record => record.id === id)
    if (other) emit('compare', { first: run, second: other })
    else emit('compare')
  }
})
function pick(event: Event) {
  compareId.value = ''
  picked.value = (event.target as HTMLSelectElement).value
}
function recordLabel(run: SavedRun) {
  const statuses = { succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', running: '运行中', partial: '部分完成' }
  return [run.sampleName, statuses[run.status], new Date(run.createdAt).toLocaleString()].join(' · ')
}
</script>

<template>
  <section class="panel pipeline-history" aria-label="运行历史">
    <h2 class="section-title">运行历史</h2>
    <p v-if="!selected" class="small muted">暂无运行记录</p>
    <template v-else>
      <div class="history-controls">
        <label class="small">运行记录
          <select :value="selected.id" aria-label="运行记录" @change="pick">
            <option v-for="run in records" :key="run.id" :value="run.id">{{ recordLabel(run) }}</option>
          </select>
        </label>
        <label v-if="selected.status === 'succeeded' && (comparable.length || hasCurrent)" class="small">对比记录
          <select v-model="compareId" aria-label="对比记录">
            <option value="">不对比</option>
            <option v-if="hasCurrent" value="current">当前结果</option>
            <option v-for="run in comparable" :key="run.id" :value="run.id">{{ recordLabel(run) }}</option>
          </select>
        </label>
      </div>
      <div v-if="!compareId && selected.steps.length" class="history-controls" aria-label="节点回放">
        <Button label="上一节点" size="small" outlined :disabled="stepIndex <= 0" @click="stepIndex--" />
        <Button :label="stepIndex === -1 ? '开始回放' : '下一节点'" size="small" outlined
          :disabled="stepIndex >= selected.steps.length - 1" @click="stepIndex++" />
        <Button v-if="stepIndex >= 0" label="运行概览" size="small" text @click="stepIndex = -1" />
        <span v-if="stepIndex >= 0" class="small muted">{{ stepIndex + 1 }} / {{ selected.steps.length }}</span>
      </div>
      <div v-if="!compareId" class="history-results">
        <HistoricalRunView :run="selected" :step-index="stepIndex" :registry="registry" :database="database" :codec="codec" />
      </div>
    </template>
  </section>
</template>

<style scoped>
.pipeline-history { display: grid; gap: var(--space-3); padding: var(--space-3); }
.history-controls { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.history-controls label { display: grid; gap: var(--space-1); min-width: 0; max-width: 100%; }
.history-controls select { width: 100%; }
</style>
