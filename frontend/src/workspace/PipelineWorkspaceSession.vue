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
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch, watchEffect } from 'vue'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import Message from 'primevue/message'
import type { GradCam } from '../api/classification'
import type { ClassificationPredictions } from '../operations/backend/classification'
import { PYTHON_BACKEND } from '../executors/backend/spec'
import { backendArtifactCodec } from '../executors/backend/persistence'
import { classificationActions } from '../renderers/classification/context'
import { categorySamples } from '../samples/definitions/samples'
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
const executorId = algorithm?.executorId ?? props.executorId
const artifactCodec = executorId === PYTHON_BACKEND.id ? backendArtifactCodec : props.artifactCodec
const referenceCam = shallowRef<GradCam>()
const demoSampleIds = props.registry.categories.get(props.categoryId ?? '')?.demoSampleIds
const presentation = algorithm?.presentation
const projection = plan ? projectPipeline(plan) : undefined

let runs!: ReturnType<typeof useRunStore>
let selection!: ReturnType<typeof useSelectionStore>

const samples = useSampleStore({
  algorithm, categoryId: props.categoryId, registry: props.registry, store, database: props.database,
  loadDemos: props.loadDemos,
  onBeforeChange: () => {
    referenceCam.value = undefined
    runs.cancelPendingUpdate()
    runs.clearRun()
  },
  onApplied: ({ input, restoredArtifacts, signal, preserveParameters }) => {
    if (preserveParameters) return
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
  algorithmId: props.algorithmId, version: props.version, categoryId: props.categoryId, executorId,
  registry: props.registry, store, database: props.database, artifactCodec, plan, definitionError,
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

const demoSamples = computed(() => {
  const remote = samples.demoCatalog.value?.samples
  return remote && [...remote, ...categorySamples(props.categoryId, demoSampleIds).filter(sample => sample.type === 'video')]
})

const targetField = runs.fields.find(field => field.spec.id === 'targetClassIndex')
if (targetField) {
  provide(classificationActions, {
    referenceCam,
    selectTarget(index) {
      if (runs.running.value || runs.readParameter(targetField) === index) return
      const ref = runs.refs.value['predictions']
      const pred = ref ? store.read(ref).value as ClassificationPredictions | undefined : undefined
      const current = pred?.gradCam
      if (current && 'overlayBase64' in current && !referenceCam.value && runs.readParameter(targetField) === -1) {
        referenceCam.value = current
      }
      runs.changeParameter(targetField, index)
      selection.selectNode('predictions')
      void runs.run()
    },
  })
}

function changeParameter(...args: Parameters<typeof runs.changeParameter>) {
  if (args[0] !== targetField) referenceCam.value = undefined
  runs.changeParameter(...args)
}

const error = computed(() => runs.definitionError || samples.restoreIssue.value || samples.sampleIssue.value || runs.currentRun.value?.error)

const nextStepLabel = computed(() => {
  const id = runs.nextSteps.value[0]
  return id ? projection?.graph.find(op => op.id === id)?.label : undefined
})

const actualExecutorLabel = computed(() => {
  const run = runs.currentRun.value
  const label = run?.executorLabel ?? runs.executor?.label
  const device = Object.values(run?.dataInstances ?? {}).find(artifact => artifact.metadata.backend)?.metadata.backend
  return typeof device === 'string' ? label + ' · ' + device.toUpperCase() : label
})

watchEffect(() => {
  const ready = runs.ready.value
    || (executorId !== PYTHON_BACKEND.id && initialRestorePending.value && !!plan && !runs.running.value && !runs.parameterIssue.value)
  emit('toolbar-state', {
    running: runs.running.value,
    ready,
    hasNextStep: runs.nextSteps.value.length > 0,
    nextStepLabel: nextStepLabel.value,
    hasParameters: runs.hasParameters,
    executorLabel: actualExecutorLabel.value,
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

const finalOutput = computed(() => {
  const run = runs.result.value
  const outputId = algorithm?.pipeline.outputNodeIds[0]
  const ref = outputId && run?.dataInstances[outputId]?.dataRef
  return ref ? store.read(ref).value : undefined
})

defineExpose({
  currentRun: runs.currentRun,
  finalOutput,
  openMedia: () => { mediaOpen.value = true },
  openCache: () => { cacheOpen.value = true },
  runAll: () => runs.run(),
  runStep: () => runs.run(runs.nextSteps.value[0]),
  resetParameters: () => { referenceCam.value = undefined; runs.resetParameters() },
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
    :demo-sample-ids="demoSampleIds" :demo-samples="demoSamples" :demo-pairs="samples.demoCatalog.value?.pairs"
    :preferred-sample-ids="algorithm?.defaultSampleIds" :media-inputs="samples.mediaInputs" :source="samples.source.value"
    :media-reset="samples.mediaReset.value" :database="database"
    :refresh-key="runs.stateRevision.value + samples.savedSamples.value.length" :compatible="samples.sampleCompatibility"
    @after-hide="emit('focus-sample')" @select="samples.selectMedia" @choose="samples.restoreMedia" @choose-pair="samples.selectDemo" />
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
      <span v-if="samples.source.value" class="sample-tag">{{ samples.source.value.sample.name }}</span>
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
    @update:open="emit('update:inspectorOpen', $event)" @change="changeParameter" />
  <Drawer v-if="narrow" :visible="drawer === 'inspector'" header="全局控件" :pt="{ root: { 'aria-label': '全局控件' } }" position="right"
    @update:visible="visible => { if (!visible && drawer === 'inspector') emit('update:drawer', undefined) }">
    <GlobalControls :algorithm="algorithm" :projection="projection" :fields="runs.fields" :revision="runs.revision.value"
      :read="runs.readParameter" :field-id="runs.fieldId" :registry="registry" :store="store" :refs="runs.refs.value"
      :selected-operation-id="selection.selectedOperation.value?.id"
      :selected-operation-ids="selection.selectedOperationIds.value"
      :hint="presentation?.parameterHint ?? runs.parameterIssue.value" :invalid="!!runs.parameterIssue.value"
      @change="changeParameter" />
  </Drawer>
</template>

<style scoped>
.output { grid-area: output; display: grid; gap: var(--space-3); min-width: 0; }
</style>
