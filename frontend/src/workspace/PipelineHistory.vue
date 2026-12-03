<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch, type Component } from 'vue'
import Button from 'primevue/button'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { ArtifactCodec, RunJournal, SavedRun } from '../core/execution/runJournal'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import HistoricalRunView from './HistoricalRunView.vue'

const props = defineProps<{
  algorithmId: string
  revision: number
  journal: RunJournal
  registry: RuntimeRegistry<Component>
  database: ExperimentDatabase
  codec: ArtifactCodec
}>()

const records = shallowRef<readonly SavedRun[]>([])
const selectedId = ref('')
const compareId = ref('')
const stepIndex = ref(-1)
const pending = ref(true)
const selected = computed(() => records.value.find(run => run.id === selectedId.value))
const comparable = computed(() => records.value.filter(run => run.id !== selectedId.value && run.status === 'succeeded'))
const compared = computed(() => comparable.value.find(run => run.id === compareId.value))

let revision = 0
watch(() => [props.algorithmId, props.revision] as const, async () => {
  const request = ++revision
  const available = await props.journal.list(props.algorithmId)
  if (request !== revision) return
  records.value = available
  pending.value = false
  if (!available.some(run => run.id === selectedId.value)) selectedId.value = available[0]?.id ?? ''
}, { immediate: true })

watch(selectedId, () => {
  compareId.value = ''
  stepIndex.value = -1
})
watch(compareId, () => { stepIndex.value = -1 })
onBeforeUnmount(() => { revision++ })

function recordLabel(run: SavedRun) {
  const statuses = { succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', running: '运行中' }
  return [run.sampleName, statuses[run.status], new Date(run.createdAt).toLocaleString()].join(' · ')
}
</script>

<template>
  <section class="panel pipeline-history" aria-label="运行历史">
    <h2 class="section-title">运行历史</h2>
    <p v-if="!records.length" class="small muted">{{ pending ? '正在读取' : '暂无运行记录' }}</p>
    <template v-else-if="selected">
      <div class="history-controls">
        <label class="small">运行记录
          <select v-model="selectedId" aria-label="运行记录">
            <option v-for="run in records" :key="run.id" :value="run.id">{{ recordLabel(run) }}</option>
          </select>
        </label>
        <label v-if="selected.status === 'succeeded' && comparable.length" class="small">对比记录
          <select v-model="compareId" aria-label="对比记录">
            <option value="">不对比</option>
            <option v-for="run in comparable" :key="run.id" :value="run.id">{{ recordLabel(run) }}</option>
          </select>
        </label>
      </div>
      <div v-if="!compared && selected.steps.length" class="history-controls" aria-label="节点回放">
        <Button label="上一节点" size="small" outlined :disabled="stepIndex <= 0" @click="stepIndex--" />
        <Button :label="stepIndex === -1 ? '开始回放' : '下一节点'" size="small" outlined
          :disabled="stepIndex >= selected.steps.length - 1" @click="stepIndex++" />
        <Button v-if="stepIndex >= 0" label="运行概览" size="small" text @click="stepIndex = -1" />
        <span v-if="stepIndex >= 0" class="small muted">{{ stepIndex + 1 }} / {{ selected.steps.length }}</span>
      </div>
      <div class="history-results" :class="{ compared }">
        <HistoricalRunView :run="selected" :step-index="stepIndex" :registry="registry" :database="database" :codec="codec" />
        <HistoricalRunView v-if="compared" :run="compared" :registry="registry" :database="database" :codec="codec" />
      </div>
    </template>
  </section>
</template>

<style scoped>
.pipeline-history { display: grid; gap: var(--space-3); padding: var(--space-3); }
.history-controls { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.history-controls label { display: grid; gap: var(--space-1); min-width: 0; max-width: 100%; }
.history-controls select { width: 100%; }
.history-results { display: grid; gap: var(--space-3); }
.history-results.compared { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 640px) {
  .history-results.compared { grid-template-columns: 1fr; }
}
</style>
