<script setup lang="ts">
import { computed, shallowRef, watch, type Component } from 'vue'
import { restoreArtifact } from '../core/data/artifacts'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import { createDataStore } from '../core/data/store'
import type { ArtifactCodec, SavedRun } from '../core/execution/runJournal'
import type { RuntimeRegistry } from '../core/pipeline/registry'
import type { DataRef } from '../core/schema/data'
import PipelineDataView from './PipelineDataView.vue'
import { provideArtifactSelection } from './artifactSelection'

const props = defineProps<{
  run: SavedRun
  stepIndex?: number
  overview?: boolean
  registry: RuntimeRegistry<Component>
  database: ExperimentDatabase
  codec: ArtifactCodec
}>()

const statusLabels = { succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', running: '运行中', partial: '部分完成' }
const store = createDataStore()
provideArtifactSelection()
const step = computed(() => props.run.steps[props.stepIndex ?? -1])
const nodes = computed(() => step.value?.views ?? [...props.run.inputs, ...props.run.outputs])
const refs = shallowRef<Readonly<Record<string, DataRef>>>({})
const loading = shallowRef(false)
const failed = shallowRef(false)
function format(values: Readonly<Record<string, unknown>> = {}, labels?: Readonly<Record<string, string>>) {
  return Object.entries(values).map(([id, value]) => (labels?.[id] ?? id) + ' ' + String(value)).join(' · ')
}

const parameters = computed(() => step.value
  ? format(props.run.operationParameters[step.value.operationId])
  : format(props.run.parameters, props.run.parameterLabels))
const operations = computed(() => Object.entries(props.run.operationParameters).filter(([, values]) => Object.keys(values).length)
  .map(([id, values]) => ({ id, label: props.run.operationLabels?.[id] ?? id, values: format(values) })))

watch(() => [props.run, step.value] as const, ([run, selected], _, onCleanup) => {
  let current = true
  const owner = store.createOwner('history')
  refs.value = {}
  failed.value = false
  loading.value = true
  onCleanup(() => {
    current = false
    store.release(owner)
  })
  const artifacts = {
    ...run.inputArtifacts,
    ...Object.assign({}, ...run.steps.slice(0, selected ? (props.stepIndex ?? 0) + 1 : undefined).map(item => item.artifacts)),
  }
  const ids = new Set(nodes.value.flatMap(node => [
    node.id, ...node.renderers.flatMap(config => Object.values(config.bindings ?? {})),
  ]))
  void Promise.all([...ids].map(async id => {
    const artifact = artifacts[id]
    if (!artifact) return
    try {
      return [id, await restoreArtifact(props.database, store, owner, artifact, props.codec.decode)] as const
    } catch {
      if (current) failed.value = true
    }
  })).then(results => {
    if (!current) return
    refs.value = Object.fromEntries(results.flatMap(entry => entry ? [entry] : []))
    loading.value = false
  })
}, { immediate: true })
</script>

<template>
  <article class="historical-run">
    <h3 class="section-title">{{ run.sampleName }}</h3>
    <p class="small muted">{{ run.executorLabel }} · {{ statusLabels[run.status] }} · {{ run.algorithmVersion }}</p>
    <p v-if="parameters" class="small historical-parameters">{{ parameters }}</p>
    <details v-if="!step && operations.length" class="small">
      <summary>算子参数</summary>
      <p v-for="operation in operations" :key="operation.id">{{ operation.label }} · {{ operation.values }}</p>
    </details>
    <p v-if="run.error && !step" class="small">{{ run.error }}</p>
    <div v-if="step" class="history-step">
      <h4>{{ step.label }}</h4>
      <p class="small">
        {{ step.status === 'running' && run.status === 'interrupted' ? '已中断' : statusLabels[step.status] }}
        <span v-if="step.source">· {{ step.source === 'cached' ? '缓存命中' : '实际计算' }}</span>
        <span v-if="step.finishedAt !== undefined">· {{ Math.max(0, step.finishedAt - step.startedAt).toFixed(1) }} ms</span>
      </p>
      <p v-if="step.error" class="small">{{ step.error }}</p>
    </div>
    <p v-if="failed" class="small" role="status">部分产物不可用</p>
    <div class="historical-images" :class="{ overview }">
      <PipelineDataView v-for="node in nodes" :key="node.id" :node="node" :registry="registry"
        :store="store" :refs="refs" show-provenance :parameter-values="{ ...run.parameters, ...run.operationParameters[step?.operationId ?? ''] }"
        :empty="loading ? '正在读取' : '产物不可用'" />
    </div>
  </article>
</template>

<style scoped>
.historical-run { display: grid; gap: var(--space-2); min-width: 0; }
.historical-images { display: grid; gap: var(--space-3); --preview-height: clamp(140px, 21dvh, 220px); }
.historical-images.overview { grid-template-columns: repeat(2, minmax(0, 1fr)); }
</style>
