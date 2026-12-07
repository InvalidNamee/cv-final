<script lang="ts">
export interface ToolbarState {
  running: boolean
  ready: boolean
  hasNextStep: boolean
  nextStepLabel?: string
  hasParameters: boolean
  executorLabel?: string
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import Message from 'primevue/message'
import { createDataStore } from '../core/data/store'
import type { RunInput } from '../core/execution/contracts'
import { projectPipeline } from '../core/pipeline/projection'
import { RUN_STATUS_LABELS, resolvePipelineSession, useRunStore } from '../stores/run-store'
import { useSampleStore } from '../stores/sample-store'
import { useSelectionStore } from '../stores/selection-store'
import StepDetailPanel from './inspector/StepDetailPanel.vue'
import PipelineGraph from './pipeline/PipelineGraph.vue'
import GlobalControls from './sidebar/GlobalControls.vue'
import InspectorSidebar from './sidebar/InspectorSidebar.vue'
import CacheManagement from './toolbar/CacheManagement.vue'
import MediaPickerDialog from './toolbar/MediaPickerDialog.vue'
import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps & {
  narrow: boolean
  inspectorOpen: boolean
  drawer?: 'library' | 'inspector'
  cacheAlgorithms: readonly { id: string; name: string }[]
  expectSample?: boolean
}>()

const emit = defineEmits<{
  'update:inspectorOpen': [open: boolean]
  'update:drawer': [drawer: 'library' | 'inspector' | undefined]
  'source-change': [source: RunInput | undefined]
  'toolbar-state': [state: ToolbarState]
  'focus-sample': []
  'focus-cache': []
}>()

const mediaOpen = ref(false)
const cacheOpen = ref(false)
const initialRestorePending = ref(!!props.expectSample)

const store = props.dataStore ?? createDataStore()
const { plan, definitionError } = resolvePipelineSession(props.registry, props.algorithmId, props.executorId, props.version)
const algorithm = plan?.algorithm
const presentation = algorithm?.presentation
const projection = plan ? projectPipeline(plan) : undefined

let runs!: ReturnType<typeof useRunStore>
let selection!: ReturnType<typeof useSelectionStore>

const samples = useSampleStore({
  algorithm, categoryId: props.categoryId, registry: props.registry, store, database: props.database,
  onBeforeChange: () => { runs.cancelPendingUpdate(); runs.clearRun() },
  onApplied: ({ input, restoredArtifacts, signal }) => {
    runs.resetParametersForSample()
    if (restoredArtifacts && signal) {
      void runs.recoverPipeline(input, restoredArtifacts, signal).catch(() => {
        if (!signal.aborted) samples.restoreIssue.value = '无法恢复最近运行，可重新运行流程'
      })
    }
  },
  onSampleAccepted: () => { mediaOpen.value = false },
})

watch(samples.source, value => {
  if (value || !initialRestorePending.value) emit('source-change', value)
}, { immediate: true })

runs = useRunStore({
  algorithmId: props.algorithmId, version: props.version, categoryId: props.categoryId, executorId: props.executorId,
  registry: props.registry, store, database: props.database, artifactCodec: props.artifactCodec, plan, definitionError,
}, {
  source: samples.source, boundRefs: samples.boundRefs, sampleIssues: samples.sampleIssues,
  restoringMedia: samples.restoringMedia, getSelectionRevision: samples.getSelectionRevision,
  waitForPendingSave: samples.waitForPendingSave, abortRecovery: samples.abortRecovery,
  onStepSucceeded: operationId => {
    const stage = selection.stageForOperation(operationId)
    if (stage && selection.isStageCollapsed(stage.id)) {
      selection.selectedId.value = 'stage:' + stage.id
    } else {
      selection.selectedId.value = operationId
    }
  },
})

selection = useSelectionStore({
  plan, projection, fields: runs.fields, store, source: samples.source, refs: runs.refs,
  readValues: runs.readValues, onSelectOperation: operationId => runs.setStepCursor(operationId),
})

const error = computed(() => runs.definitionError || samples.restoreIssue.value || samples.sampleIssue.value || runs.currentRun.value?.error)

const nextStepLabel = computed(() => {
  const id = runs.nextSteps.value[0]
  return id ? projection?.graph.find(op => op.id === id)?.label : undefined
})

watchEffect(() => {
  const ready = runs.ready.value
    || (initialRestorePending.value && !!plan && !runs.running.value && !runs.parameterIssue.value)
  emit('toolbar-state', {
    running: runs.running.value,
    ready,
    hasNextStep: runs.nextSteps.value.length > 0,
    nextStepLabel: nextStepLabel.value,
    hasParameters: runs.hasParameters,
    executorLabel: runs.currentRun.value?.executorLabel ?? runs.executor?.label,
  })
})

const statusBadge = computed(() => {
  if (runs.restored.value) return { label: '已恢复', tone: 'restored' }
  if (runs.running.value) return { label: '运行中', tone: 'running' }
  if (runs.result.value) return { label: '处理完成', tone: 'done' }
  if (error.value) return { label: '处理未完成', tone: 'error' }
  if (runs.currentRun.value?.status === 'partial') return { label: '部分完成', tone: 'partial' }
  if (samples.source.value) return { label: '待运行', tone: 'idle' }
  return { label: '请选择图像或选取视频帧', tone: 'idle' }
})

defineExpose({
  openMedia: () => { mediaOpen.value = true },
  openCache: () => { cacheOpen.value = true },
  runAll: () => runs.run(),
  runStep: () => runs.run(runs.nextSteps.value[0]),
  resetParameters: () => runs.resetParameters(),
})

onMounted(() => {
  void samples.init().finally(() => {
    initialRestorePending.value = false
    if (!samples.source.value) emit('source-change', undefined)
  })
})
onBeforeUnmount(() => { selection.dispose(); runs.dispose(); samples.dispose() })
</script>

<template>
  <Dialog v-model:visible="cacheOpen" modal dismissable-mask header="缓存管理"
    :style="{ width: 'min(46rem, 94vw)' }" @after-hide="emit('focus-cache')">
    <CacheManagement v-if="database && cacheOpen" :database="database" :algorithms="cacheAlgorithms" />
  </Dialog>
  <MediaPickerDialog v-model:visible="mediaOpen" :category-id="categoryId"
    :demo-sample-ids="registry.categories.get(categoryId ?? '')?.demoSampleIds"
    :preferred-sample-ids="algorithm?.defaultSampleIds" :media-inputs="samples.mediaInputs" :source="samples.source.value"
    :media-reset="samples.mediaReset.value" :database="database"
    :refresh-key="runs.stateRevision.value + samples.savedSamples.value.length" :compatible="samples.sampleCompatibility"
    @after-hide="emit('focus-sample')" @select="samples.selectMedia" @choose="samples.restoreMedia" />
  <div class="output">
    <div class="output-header">
      <h1 class="page-title">{{ algorithm?.name ?? '实验工作区' }}</h1>
      <div v-if="algorithm && projection" class="algo-header">
        <p class="algo-summary">{{ algorithm.description }}</p>
        <div class="algo-io-row" aria-label="算法输入输出">
          <div class="io-badge-group" aria-label="输入节点">
            <span v-for="node in projection.inputs" :key="node.id" class="io-pill io-pill--in">
              <span class="io-pill-kind">输入</span><span>{{ node.label }}</span>
            </span>
          </div>
          <div class="io-badge-group" aria-label="输出节点">
            <span v-for="node in projection.outputs" :key="node.id" class="io-pill io-pill--out">
              <span class="io-pill-kind">输出</span><span>{{ node.label }}</span>
            </span>
          </div>
        </div>
      </div>
    </div>
    <Message v-if="error" severity="error" size="small" role="alert">{{ error }}</Message>
    <PipelineGraph v-if="projection" :projection="projection" :registry="registry" :store="store" :refs="runs.refs.value"
      :selected="selection.selectedId.value" :cursor="runs.nextSteps.value[0]" :states="runs.currentRun.value?.operationStates"
      :collapsed-stages="selection.collapsedStages.value"
      @select="selection.selectNode"
      @toggle-stage="selection.toggleStage"
      @expand-all="selection.expandAllStages"
      @collapse-all="selection.collapseAllStages" />
    <p v-if="samples.saveIssue.value || samples.restoreIssue.value || runs.journalIssue.value" role="status" class="small">
      {{ samples.restoreIssue.value || samples.saveIssue.value || runs.journalIssue.value }}
    </p>
    <div class="status-line" aria-live="polite">
      <span class="status-tag" :class="'status-tag--' + statusBadge.tone">{{ statusBadge.label }}</span>
      <span v-if="runs.restored.value" class="status-tag status-tag--restored-sub">{{ RUN_STATUS_LABELS[runs.currentRun.value?.status ?? runs.restored.value.status] }}</span>
      <span v-if="samples.source.value" class="sample-tag">{{ samples.selections.values().next().value?.label ?? samples.source.value.sample.name }}</span>
    </div>
    <StepDetailPanel :projection="projection" :selected-data="selection.selectedData.value"
      :selected-step="selection.selectedStep.value"
      :selected-stage="selection.selectedStage.value"
      :states="runs.currentRun.value?.operationStates"
      :cursor="runs.nextSteps.value[0]"
      :detail-nodes="selection.detailNodes.value"
      :values="selection.inspectedValues.value" :registry="registry" :store="store" :refs="runs.refs.value"
      @select-stage-step="selection.expandStageAndSelect"
      @expand-stage="selection.expandStage" />
  </div>
  <InspectorSidebar v-if="!narrow" :open="inspectorOpen" :algorithm="algorithm" :projection="projection"
    :fields="runs.fields" :revision="runs.revision.value" :read="runs.readParameter" :field-id="runs.fieldId"
    :registry="registry" :store="store" :refs="runs.refs.value"
    :selected-operation-id="selection.selectedOperation.value?.id"
    :selected-operation-ids="selection.selectedOperationIds.value"
    :hint="presentation?.parameterHint ?? runs.parameterIssue.value" :invalid="!!runs.parameterIssue.value"
    @update:open="emit('update:inspectorOpen', $event)" @change="runs.changeParameter" />
  <Drawer v-if="narrow" :visible="drawer === 'inspector'" header="全局控件" position="right"
    @update:visible="visible => { if (!visible && drawer === 'inspector') emit('update:drawer', undefined) }">
    <GlobalControls :algorithm="algorithm" :projection="projection" :fields="runs.fields" :revision="runs.revision.value"
      :read="runs.readParameter" :field-id="runs.fieldId" :registry="registry" :store="store" :refs="runs.refs.value"
      :selected-operation-id="selection.selectedOperation.value?.id"
      :selected-operation-ids="selection.selectedOperationIds.value"
      :hint="presentation?.parameterHint ?? runs.parameterIssue.value" :invalid="!!runs.parameterIssue.value"
      @change="runs.changeParameter" />
  </Drawer>
</template>

<style scoped>
.output { grid-area: output; display: grid; gap: var(--space-3); min-width: 0; }
</style>
