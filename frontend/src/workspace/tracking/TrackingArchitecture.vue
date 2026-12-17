<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import type { TrackingFrameResult } from '../../api/tracking'
import { pipelineRegistry } from '../../app/pipelineRegistry'
import { createDataStore } from '../../core/data/store'
import type { PipelineProjection } from '../../core/pipeline/projection'
import type { DataRef } from '../../core/schema/data'
import PipelineGraph from '../pipeline/PipelineGraph.vue'
import StepDetailPanel from '../inspector/StepDetailPanel.vue'
import TrackingExampleViz from './TrackingExampleViz.vue'
import type { TrackingArchId } from './TrackingSidebar.vue'
import { trackingLabels } from './trackingPipeline'
import { populateTrackingPreviewStore } from './trackingPreviews'

const props = defineProps<{
  arch?: TrackingArchId
  projection: PipelineProjection
  result?: TrackingFrameResult
  values: Record<string, unknown>
}>()
const selected = defineModel<string>({ required: true })
const store = createDataStore()
const refs = shallowRef<Record<string, DataRef>>({})
let previewOwner: string | undefined

function releasePreviewOwner() {
  if (!previewOwner) return
  store.release(previewOwner)
  previewOwner = undefined
}

watch(
  [() => props.arch, () => props.projection],
  ([arch, nextProjection]) => {
    releasePreviewOwner()
    if (!arch) {
      refs.value = {}
      return
    }
    const populated = populateTrackingPreviewStore(arch, nextProjection, store)
    previewOwner = populated.owner
    refs.value = populated.refs
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  releasePreviewOwner()
})
const predictionPath = new Set([
  'data:history', 'op:predict', 'data:predicted', 'op:manage', 'data:retained',
  'stage:association', 'op:overlay', 'data:tracks',
])
const collapsed = shallowRef(new Set<string>())
const labels = computed(() => trackingLabels(props.projection, props.result))
const stage = computed(() => props.projection.stages.find(s => 'stage:' + s.id === selected.value))
const operation = computed(() => props.projection.graph.find(op =>
  op.id === selected.value || op.outputs.some(o => o.data.id === selected.value))
  ?? props.projection.graph.find(op => op.inputs.some(i => i.data.id === selected.value)))
const step = computed(() => props.projection.steps.find(s => s.operationId === operation.value?.id))
const data = computed(() => [...props.projection.inputs, ...step.value?.nodes ?? []].find(d => d.id === selected.value))

watch(() => props.projection, (next, previous) => {
  if (stage.value || operation.value) return
  const owner = previous.producers[selected.value] ?? selected.value
  const group = previous.stages.find(s => s.operationNodeIds.includes(owner))
  const nextGroup = group && next.stages.find(s => s.id === group.id)
  if (nextGroup) {
    selected.value = 'stage:' + nextGroup.id
  } else {
    selected.value = next.steps.at(-1)?.id ?? next.graph.at(-1)?.id ?? ''
  }
})

function fold(next: Set<string>) {
  const group = props.projection.stages.find(s => next.has(s.id)
    && (s.operationNodeIds.includes(selected.value) || s.internalDataNodeIds.includes(selected.value)))
  if (group) selected.value = 'stage:' + group.id
  collapsed.value = next
}

function expand(id: string, target?: string) {
  const next = new Set(collapsed.value)
  next.delete(id)
  fold(next)
  if (target) selected.value = target
}

function toggle(id: string) {
  if (collapsed.value.has(id)) expand(id)
  else fold(new Set(collapsed.value).add(id))
}
</script>

<template>
  <section class="architecture" aria-label="网络与追踪架构">
    <header>
      <h2 class="section-title">网络与追踪架构</h2>
      <span class="small muted">{{ result ? (result.predictedOnly ? '纯预测 · 跳过检测与关联' : '检测帧 · ' + result.detectionCount + ' 个检测框') : arch ? '示例演算 · 参数联动' : '等待视频帧' }}</span>
    </header>
    <PipelineGraph :projection="projection" :registry="pipelineRegistry" :store="store" :refs="refs"
      :highlighted-path="result?.predictedOnly ? predictionPath : undefined"
      :selected="selected" :status-labels="labels" :collapsed-stages="collapsed"
      @select="selected = $event" @toggle-stage="toggle" @expand-all="fold(new Set())"
      @collapse-all="fold(new Set(projection.stages.map(s => s.id)))" />
    <StepDetailPanel :projection="projection" :selected-step="step" :selected-stage="stage" :selected-data="data"
      :detail-nodes="[]" :values="values" :registry="pipelineRegistry" :store="store" :refs="refs"
      :status-labels="labels" @select-stage-step="expand" @expand-stage="expand">
      <template #visualization>
        <TrackingExampleViz
          v-if="arch && !result && operation"
          :arch="arch"
          :operation-id="operation.id"
          :values="values"
        />
        <template v-else-if="operation">
          <div class="flow small" :style="{ '--accent': operation.color }">
            <span>结构示意</span>
            <span>{{ operation.inputs.map(i => i.data.label).join(' + ') }}</span>
            → <strong>{{ operation.label }}</strong> →
            <span>{{ operation.outputs.map(o => o.data.label).join(' · ') }}</span>
          </div>
          <p v-if="operation.id === 'sample' && result" class="small">
            送检图像 {{ result.imageSize.width }} × {{ result.imageSize.height }} px · 解码 {{ result.timingMs.decodeMs.toFixed(1) }} ms
          </p>
          <slot v-else-if="operation.id === 'overlay'" />
          <p v-else-if="labels[operation.id] === '已跳过'" class="small">当前为纯预测帧，已跳过此步骤。</p>
          <p v-else-if="['merge', 'decode'].includes(operation.id) && result" class="small">
            检测框 {{ result.detectionCount }} 个 · 检测耗时 {{ result.timingMs.detectMs.toFixed(1) }} ms
          </p>
          <p v-else-if="operation.id === 'manage' && result" class="small">
            保留 {{ result.tracks.length }} 条轨迹 · 追踪耗时 {{ result.timingMs.trackMs.toFixed(1) }} ms
          </p>
          <p v-else-if="['match', 'rescue'].includes(operation.id)" class="small muted">
            计算示例 · IoU 为 0.8 时分配成本为 0.2。接口未返回实际关联矩阵。
          </p>
          <p v-else class="small muted">结构示意仅描述数据流，接口未返回中间特征或内部状态。</p>
        </template>
        <p v-else class="small muted">选择模块中的步骤查看计算方法。</p>
      </template>
    </StepDetailPanel>
  </section>
</template>

<style scoped>
.architecture { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); min-width: 0; }
header, .flow { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
header { justify-content: space-between; }
.flow { padding: var(--space-3); background: var(--color-stage); border-radius: var(--radius-sm); }
.flow strong { color: var(--accent); border: 1px solid; border-radius: var(--radius-sm); padding: 4px 8px; }
p { margin: 0; }
</style>
