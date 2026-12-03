<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import 'katex/dist/katex.min.css'
import Button from 'primevue/button'
import Message from 'primevue/message'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import Tree from 'primevue/tree'
import Toolbar from 'primevue/toolbar'
import type { TreeNode } from 'primevue/treenode'
import MediaInput, { type MediaSelection } from '../features/media-input/MediaInput.vue'
import { archiveSample, createCategorySamples, type SavedSample } from '../core/data/categorySamples'
import { createDataStore } from '../core/data/store'
import { createRunJournal, type SavedRun } from '../core/execution/runJournal'
import { restoreRun } from '../core/execution/restoreRun'
import { createRunManager, stepOrder } from '../core/execution/runManager'
import type { RunInput } from '../core/execution/contracts'
import { createParameterStore, restoreParameterStore, type ParameterField } from '../core/pipeline/parameters'
import { projectPipeline } from '../core/pipeline/projection'
import { checkSample, type ResolvedPipeline } from '../core/pipeline/resolve'
import type { ExecutionRun } from '../core/schema/execution'
import type { SampleResource } from '../core/schema/sample'
import PipelineDataView from './PipelineDataView.vue'
import { provideArtifactSelection } from './artifactSelection'
import { matrix, valueAt } from './artifactValues'
import PipelineGraph from './PipelineGraph.vue'
import OperationInspector from './OperationInspector.vue'
import HistoricalRunView from './HistoricalRunView.vue'
import PipelineHistory from './PipelineHistory.vue'

import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps>()
const emit = defineEmits<{ algorithm: [selection: { algorithmId: string; categoryId?: string }] }>()

const mediaOpen = ref(false)
const libraryOpen = ref(true)
const inspectorOpen = ref(true)
const drawer = ref<'library' | 'inspector'>()
const sampleButton = ref<HTMLElement>()
const narrow = ref(false)
let breakpoint: MediaQueryList | undefined
function resize() {
  narrow.value = !!breakpoint?.matches
  if (!narrow.value) drawer.value = undefined
}
onMounted(() => {
  breakpoint = window.matchMedia?.('(max-width: 800px)')
  breakpoint?.addEventListener('change', resize)
  resize()
})
const tree = computed<TreeNode[]>(() => [...props.registry.categories.values()].map(category => ({
  key: category.id, label: category.name, selectable: false,
  children: category.algorithmIds.flatMap(id => {
    const entry = props.registry.algorithm(id)
    const compatible = category.id !== props.categoryId || !source.value
      || props.registry.compatibleAlgorithms(source.value.sample, category.id).some(candidate => candidate.id === id)
    return entry ? [{ key: category.id + ':' + id, label: entry.name + (compatible ? '' : '（需换素材）'),
      data: { categoryId: category.id, algorithmId: id } }] : []
  }),
})))
const expandedCategories = ref<Record<string, boolean>>(Object.fromEntries([...props.registry.categories.keys()].map(id => [id, true])))
const selectedAlgorithm = computed(() => ({ [props.categoryId + ':' + props.algorithmId]: true }))
function selectAlgorithm(node: TreeNode) {
  if (!node.data) return
  drawer.value = undefined
  emit('algorithm', node.data)
}

const store = props.dataStore ?? createDataStore()
const currentRun = shallowRef<ExecutionRun>()
const source = shallowRef<RunInput>()
const selections = new Map<string, { resource: SampleResource; label: string }>()
const revision = ref(0)
const mediaReset = ref(0)
const restoringMedia = ref(false)
let selectionRevision = 0
const savedSamples = shallowRef<readonly SavedSample[]>([])
const saveIssue = ref('')
const restoreIssue = ref('')
const journalIssue = ref('')
const historyOpen = ref(false)
const historyRevision = ref(0)
const journal = props.database && props.artifactCodec
  ? createRunJournal(props.database, props.artifactCodec, () => {
    journalIssue.value = '部分实验数据仅在当前页面可用，刷新后可能丢失'
  }, () => { historyRevision.value++ }, props.categoryId) : undefined
const categorySamples = props.database && props.categoryId
  ? createCategorySamples(props.database, props.categoryId) : undefined

const executor = props.registry.executors.get(props.executorId)
let plan: ResolvedPipeline | undefined
let parameters: ReturnType<typeof createParameterStore> | undefined
let manager: ReturnType<typeof createRunManager> | undefined
let definitionError = ''
try {
  const resolved = props.registry.resolve(props.algorithmId, props.executorId, props.version)
  parameters = createParameterStore(resolved)
  parameters.snapshot()
  manager = createRunManager(props.registry, store, props.executorId, run => { currentRun.value = run }, journal)
  plan = resolved
} catch (cause) {
  definitionError = cause instanceof Error ? cause.message : '无法读取流程定义'
}

const algorithm = plan?.algorithm
const artifactSelection = provideArtifactSelection()
watch(source, () => {
  artifactSelection.pixel = undefined
  artifactSelection.gray = 0
  artifactSelection.outputGray = undefined
})
const presentation = algorithm?.presentation
const mediaInputs = algorithm?.sampleContract.inputs.filter(input => input.schema.type === 'image') ?? []
const fields = parameters?.fields ?? []
const manualFields = fields.filter(field => !field.spec.updatePolicy || field.spec.updatePolicy === 'manual')
let submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
let pendingUpdate: ReturnType<typeof setTimeout> | undefined
const projection = plan ? projectPipeline(plan) : undefined
const selectedId = ref(projection?.graph.find(op => fields.some(field => belongsTo(field, op.id)))?.id)
const selectedOperation = computed(() => projection?.graph.find(op =>
  op.id === selectedId.value || op.id === projection.producers[selectedId.value ?? '']))
const selectedData = computed(() => plan?.data.get(selectedId.value ?? ''))
const selectedStep = computed(() => {
  const id = selectedOperation.value?.id
  const step = projection?.steps.find(item => item.operationId === id)
  if (step || !id) return step
  const operation = plan?.operations.get(id)
  const presentation = { ...operation?.definition.presentation, ...operation?.node.presentationOverrides }
  return { id, label: selectedOperation.value!.label, operationId: id, nodes: [], presentation,
    explainers: presentation.explainers ?? [] }
})
function belongsTo(field: ParameterField, id?: string) {
  if (field.operationId) return field.operationId === id
  const bindings = algorithm?.parameterBindings?.[field.spec.id]
  return bindings?.length ? bindings.some(binding => binding.operationNodeId === id) : !id
}
const inspectedFields = computed(() => fields.filter(field => belongsTo(field, selectedOperation.value?.id)))
const nextSteps = ref<string[]>(plan?.sequence.map(operation => operation.node.id) ?? [])
let explicitStep = false
let recovery: AbortController | undefined
const restored = shallowRef<SavedRun>()
const statusLabels = { succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', running: '运行中', partial: '部分完成' }
const displayDetails = ref(false)
const pinned = ref<string[]>([])
const records = shallowRef<SavedRun[]>([])
const historyCompare = shallowRef<{ first: SavedRun | 'current'; second: SavedRun }>()
const last = computed(() => records.value.find(record => record.sampleId === source.value?.sample.id
  && (record.categoryId === undefined || record.categoryId === props.categoryId)))
let historyRequest = 0
watch(() => [source.value?.sample.id, historyRevision.value], async () => {
  const request = ++historyRequest
  if (!journal) return
  const list = await journal.list(props.algorithmId)
  if (request === historyRequest) records.value = list
}, { immediate: true })

function selectNode(id: string) {
  selectedId.value = id
  displayDetails.value = true
  historyCompare.value = undefined
  const start = selectedOperation.value?.id ?? plan?.sequence[0]?.node.id
  if (plan && start) {
    explicitStep = true
    nextSteps.value = stepOrder(plan, start)
  }
}
const detailNodes = computed(() => selectedData.value
  ? [{ port: '数据', data: selectedData.value }]
  : [...(selectedOperation.value?.inputs.map(entry => ({ ...entry, port: '输入 · ' + entry.port })) ?? []),
    ...(selectedOperation.value?.outputs.map(entry => ({ ...entry, port: '输出 · ' + entry.port })) ?? [])])
const displayedNodes = computed(() => pinned.value.length === 2
  ? pinned.value.flatMap(id => { const data = plan?.data.get(id); return data ? [{ port: '对比', data }] : [] })
  : detailNodes.value)
function pinNode(id: string) {
  if (pinned.value.includes(id)) pinned.value = pinned.value.filter(previous => previous !== id)
  else pinned.value = [...pinned.value.slice(-1), id]
}

function clearRun() {
  manager?.clear()
  restored.value = undefined
  explicitStep = false
  historyCompare.value = undefined
  pinned.value = []
  const initial = plan?.sequence[0]?.node.id
  if (initial) nextSteps.value = plan!.sequence.map(operation => operation.node.id)
}

const running = computed(() => currentRun.value?.status === 'running')
const result = computed(() => currentRun.value?.status === 'succeeded' ? currentRun.value : undefined)
const boundRefs = computed(() => Object.fromEntries((source.value?.sample.resources ?? []).map(resource =>
  [algorithm?.sampleBindings[resource.role ?? resource.id], resource.dataRef])))
const refs = computed(() => ({
  ...boundRefs.value,
  ...Object.fromEntries(Object.entries(currentRun.value?.dataInstances ?? {}).map(([id, output]) => [id, output.dataRef])),
}))
watch(() => [artifactSelection.pixel, refs.value.gray] as const, ([pixel, gray]) => {
  if (!pixel || !gray) return
  const image = matrix(store.read(gray))
  if (!image || pixel.x >= image.cols || pixel.y >= image.rows) return
  artifactSelection.gray = valueAt(image, pixel.x, pixel.y)
  artifactSelection.outputGray = undefined
})
const inspectedValues = computed(() => {
  void revision.value
  return { ...parameters?.values(), ...parameters?.values(selectedOperation.value?.id) }
})

const sampleIssues = computed(() => algorithm && source.value
  ? checkSample(algorithm.sampleContract, source.value.sample, props.registry.sampleConstraints) : [])
const parameterIssue = computed(() => {
  void revision.value
  try {
    parameters?.snapshot()
  } catch (cause) {
    return cause instanceof Error ? cause.message : '请检查参数'
  }
  return ''
})
const sampleIssue = computed(() => {
  if (!source.value) return ''
  return sampleIssues.value[0]?.split('：').at(-1) ?? ''
})
const error = computed(() => definitionError || sampleIssue.value || currentRun.value?.error)

async function recoverPipeline(input: RunInput, inputArtifacts: Readonly<Record<string, string>>, signal: AbortSignal) {
  if (!plan || !manager || !journal || !props.database || !props.artifactCodec || sampleIssues.value.length) return
  const list = await journal.list(props.algorithmId)
  for (const saved of list) {
    if (signal.aborted) return
    if (saved.sampleId !== input.sample.id || saved.algorithmVersion !== plan.algorithm.version
        || saved.executorId !== props.executorId || saved.status === 'running'
        || (saved.categoryId !== undefined && saved.categoryId !== props.categoryId)) continue
    let candidate
    try {
      candidate = restoreParameterStore(plan, saved)
    } catch {
      continue
    }
    const { run, identities } = await restoreRun(plan, input, candidate.snapshot, saved, props.database, props.artifactCodec,
      store, inputArtifacts, signal)
    if (signal.aborted) {
      store.release(run.id)
      return
    }
    parameters = candidate.store
    revision.value++
    submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
    manager.adopt(plan, input, candidate.snapshot, run, identities)
    restored.value = saved
    if (!explicitStep) {
      const ready = new Set([...Object.keys(run.inputBindings), ...Object.keys(run.dataInstances)])
      const pending = plan.sequence.filter(operation => run.operationStates[operation.node.id].status !== 'succeeded')
      const first = pending.find(operation => operation.definition.inputs.every(port =>
        port.required === false || ready.has(operation.inputs.get(port.id)?.id ?? '')))
      nextSteps.value = first ? [first.node.id, ...pending.filter(operation => operation !== first).map(operation => operation.node.id)] : []
    }
    return
  }
}

async function restoreMedia(id?: string) {
  if (!categorySamples || !algorithm) return
  const request = ++selectionRevision
  recovery?.abort()
  recovery = new AbortController()
  const { signal } = recovery
  if (id) {
    cancelPendingUpdate()
    clearRun()
    restoringMedia.value = true
    mediaReset.value++
  }
  restoreIssue.value = ''
  try {
    const last = await categorySamples.get(id)
    if (!last || request !== selectionRevision) return
    clearRun()
    const previous = source.value
    const owner = store.createOwner('sample')
    selections.clear()
    const resources = last.resources.map(({ resource, blob, schema }) => {
      const dataRef = store.put(owner, { value: blob, schema, metadata: resource.metadata })
      const restored = { ...resource, dataRef }
      const label = typeof resource.metadata.label === 'string' ? resource.metadata.label : last.sample.name
      selections.set(resource.role ?? resource.id, { resource: restored, label })
      return restored
    })
    source.value = { owner, sample: { ...last.sample, resources } }
    if (previous) store.release(previous.owner)
    if (!signal.aborted) {
      parameters?.reset()
      revision.value++
      submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
      const artifacts = Object.fromEntries(last.resources.map(({ resource, artifactId }) =>
        [algorithm.sampleBindings[resource.role ?? resource.id], artifactId]))
      void recoverPipeline(source.value, artifacts, signal).catch(() => {
        if (!signal.aborted) restoreIssue.value = '无法恢复最近运行，可重新运行流程'
      })
    }
    if (id && !sampleIssues.value.length) {
      mediaOpen.value = false
      try {
        await categorySamples.remember(id)
      } catch {
        saveIssue.value = '素材选择仅在当前页面可用，刷新后可能丢失'
      }
    }
  } catch {
    if (request === selectionRevision) restoreIssue.value = '无法恢复已保存素材，请重新选择'
  } finally {
    if (request === selectionRevision) restoringMedia.value = false
  }
}

async function refreshSamples() {
  if (categorySamples) savedSamples.value = await categorySamples.list()
}

onMounted(() => {
  if (!categorySamples) return
  void refreshSamples().catch(() => { restoreIssue.value = '无法读取已保存素材' })
  void restoreMedia()
})

function selectMedia(role: string, selection: MediaSelection | null) {
  if (!selection) return
  const request = ++selectionRevision
  recovery?.abort()
  cancelPendingUpdate()
  restoringMedia.value = false
  restoreIssue.value = ''
  clearRun()
  const previous = source.value
  const resource = mediaInputs.find(input => input.name === role)
  const carried = [...selections.entries()].filter(([key]) => key !== role)
    .map(([key, item]) => ({ key, item, data: store.read(item.resource.dataRef) }))
  selections.clear()
  source.value = undefined
  if (carried.length || (selection && resource)) {
    const owner = store.createOwner('sample')
    for (const { key, item, data } of carried) {
      selections.set(key, { ...item, resource: { ...item.resource, dataRef: store.put(owner, data) } })
    }
    if (selection && resource) {
      const metadata = { ...selection.metadata, label: selection.label, bytes: selection.blob.size }
      const dataRef = store.put(owner, { schema: resource.schema, value: selection.blob, metadata })
      selections.set(role, { label: selection.label, resource: {
        id: role, role, type: resource.schema.type, schema: resource.schema, dataRef, metadata,
      } })
    }
    const items = [...selections.values()]
    source.value = {
      owner, sample: { id: crypto.randomUUID(), name: items.map(item => item.label).join(' · '),
        resources: items.map(item => item.resource), relations: [], tags: [], metadata: {} },
    }
  }
  if (previous) store.release(previous.owner)
  if (source.value && !sampleIssues.value.length) mediaOpen.value = false
  if (categorySamples && selection && source.value && !sampleIssues.value.length) {
    void categorySamples.save(archiveSample(source.value, store)).then(async () => {
      await refreshSamples()
      if (request === selectionRevision) saveIssue.value = ''
    }).catch(() => {
      if (request === selectionRevision) saveIssue.value = '素材仅在当前页面可用，刷新后可能丢失'
    })
  }
}

function readParameter(field: ParameterField) {
  void revision.value
  return parameters?.value(field.spec.id, field.operationId)
}

function cancelPendingUpdate() {
  clearTimeout(pendingUpdate)
  pendingUpdate = undefined
}

function changeParameter(field: ParameterField, value: unknown) {
  if (Object.is(readParameter(field), value)) return
  recovery?.abort()
  restored.value = undefined
  cancelPendingUpdate()
  parameters?.set(field.spec.id, value, field.operationId)
  revision.value++
  manager?.clear()
  historyCompare.value = undefined
  pinned.value = []
  if (!explicitStep) nextSteps.value = plan?.sequence.map(operation => operation.node.id) ?? []
  const policy = field.spec.updatePolicy ?? 'manual'
  if (policy === 'manual' || parameterIssue.value
      || manualFields.some(field => !Object.is(submittedManual.get(field), readParameter(field)))) return
  if (policy === 'immediate') run()
  else pendingUpdate = setTimeout(run, 300)
}

function resetParameters() {
  recovery?.abort()
  cancelPendingUpdate()
  parameters?.reset()
  revision.value++
  submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
  clearRun()
}
const ready = computed(() => !!plan && !!source.value && !restoringMedia.value && !running.value
  && !sampleIssues.value.length && !parameterIssue.value)

function fieldId(field: ParameterField) {
  return [props.algorithmId, field.operationId, field.spec.id].filter(Boolean).join('-')
}

async function run(operationId?: string) {
  cancelPendingUpdate()
  if (!plan || !manager || !parameters || !source.value || restoringMedia.value
      || running.value || sampleIssues.value.length || parameterIssue.value) return
  recovery?.abort()
  restored.value = undefined
  const snapshot = parameters.snapshot()
  submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
  historyCompare.value = undefined
  if (!operationId) displayDetails.value = false
  const outcome = await manager.start(plan, source.value, snapshot, operationId)
  if (operationId && currentRun.value?.id === outcome.id && outcome.operationStates[operationId]?.status === 'succeeded') {
    nextSteps.value = nextSteps.value.slice(1)
    selectedId.value = operationId
    displayDetails.value = outcome.status !== 'succeeded'
  }
}

onBeforeUnmount(() => {
  recovery?.abort()
  historyRequest++
  breakpoint?.removeEventListener('change', resize)
  selectionRevision++
  cancelPendingUpdate()
  manager?.clear()
  if (source.value) store.release(source.value.owner)
})
</script>

<template>
  <main class="page pipeline-workspace">
    <Toolbar class="work-toolbar" aria-label="实验工具条">
      <template #start>
        <span ref="sampleButton"><Button label="选择素材" size="small" outlined @click="mediaOpen = true" /></span>
        <span v-if="source" class="small muted">{{ source.sample.name }}</span>
        <Button label="运行全部" size="small" :loading="running" :disabled="!ready" @click="run()" />
        <Button label="单步运行" size="small" outlined :disabled="!ready || !nextSteps.length" @click="run(nextSteps[0])" />
        <Button label="重置参数" size="small" text :disabled="!parameters" @click="resetParameters" />
      </template>
      <template #end>
        <Button v-if="narrow" label="算法" size="small" text @click="drawer = 'library'" />
        <Button v-if="narrow" label="检查器" size="small" text @click="drawer = 'inspector'" />
        <span class="muted small">{{ currentRun?.executorLabel ?? executor?.label }}</span>
      </template>
    </Toolbar>

    <Dialog v-model:visible="mediaOpen" modal header="选择素材" class="workspace-media"
      :style="{ width: 'min(42rem, 92vw)' }" @after-hide="sampleButton?.querySelector('button')?.focus()">
      <section v-for="input in mediaInputs" :key="input.name">
        <h2 v-if="mediaInputs.length > 1" class="section-title">{{ input.name }}</h2>
        <MediaInput retain-selection :preferred-sample-ids="algorithm?.defaultSampleIds"
          :selected-label="source?.sample.resources.find(resource => resource.role === input.name)?.metadata.label as string | undefined"
          :selection-reset="mediaReset" @select="selectMedia(input.name, $event)" />
      </section>
      <label v-if="savedSamples.length" class="small">
        已保存素材
        <select aria-label="已保存素材" :value="source?.sample.id ?? ''"
          @change="restoreMedia(($event.target as HTMLSelectElement).value)">
          <option value="" disabled>选择素材</option>
          <option v-for="sample in savedSamples" :key="sample.id" :value="sample.id">{{ sample.name }}</option>
        </select>
      </label>
    </Dialog>

    <div class="workspace-layout" :class="{ 'library-collapsed': !libraryOpen, 'inspector-collapsed': !inspectorOpen, narrow }">
      <aside v-if="!narrow" class="panel work-library" aria-label="算法栏">
        <Button :label="libraryOpen ? '收起算法栏' : '展开算法栏'" size="small" text :aria-expanded="libraryOpen" @click="libraryOpen = !libraryOpen" />
        <Tree v-if="libraryOpen" v-model:expanded-keys="expandedCategories" :selection-keys="selectedAlgorithm"
          :value="tree" selection-mode="single" @node-select="selectAlgorithm" />
      </aside>

      <div class="output">
        <header class="heading">
          <h1 class="page-title">{{ algorithm?.name ?? '实验工作区' }}</h1>
          <Button v-if="displayDetails || historyCompare" label="结果概览" size="small" text
            @click="displayDetails = false; historyCompare = undefined" />
        </header>
        <Message v-if="error" severity="error" size="small" role="alert">{{ error }}</Message>
        <PipelineGraph v-if="projection" :projection="projection" :registry="registry" :store="store" :refs="refs"
          :selected="selectedId" :cursor="nextSteps[0]" :states="currentRun?.operationStates" @select="selectNode" />
        <p v-if="saveIssue || restoreIssue || journalIssue" role="status" class="small">{{ restoreIssue || saveIssue || journalIssue }}</p>
        <p class="muted small" aria-live="polite">
          {{ restored ? '已恢复的运行 · 原状态：' + statusLabels[restored.status] : running ? '正在处理…' : result ? '处理完成' : error ? '处理未完成' :
            currentRun?.status === 'partial' ? '部分完成' : source ? '待运行' : '请选择图像或选取视频帧' }}
        </p>

        <section v-if="projection && (!displayDetails || historyCompare)" class="panel comparison"
          :aria-label="presentation?.comparisonLabel ?? '输入与结果'">
          <div v-if="historyCompare && database && artifactCodec" class="run-comparison comparison-images">
            <HistoricalRunView v-if="historyCompare.first !== 'current'" :run="historyCompare.first" :registry="registry"
              :database="database" :codec="artifactCodec" />
            <div v-else class="current-comparison">
              <h2 class="section-title">当前结果 · {{ result?.sampleName }}</h2>
              <p v-if="result && fields.length" class="small">
                <span v-for="field in fields" :key="fieldId(field)">{{ field.operationLabel }} {{ field.spec.label }}
                  {{ field.operationId ? result.operationParameters[field.operationId]?.[field.spec.id] : result.parameters[field.spec.id] }} · </span>
              </p>
              <PipelineDataView v-for="node in [...projection.inputs, ...projection.outputs]" :key="node.id" :node="node"
                :store="store" :registry="registry" :refs="refs" />
            </div>
            <HistoricalRunView :run="historyCompare.second" :registry="registry" :database="database" :codec="artifactCodec" />
          </div>
          <div v-else class="comparison-images">
            <PipelineDataView v-for="node in [...projection.inputs, ...projection.outputs]" :key="node.id" :node="node"
              :store="store" :registry="registry" :refs="refs" />
          </div>
          <p v-if="result && !historyCompare" class="muted small result-info">
            {{ result.sampleName }}<template v-for="field in fields" :key="fieldId(field)"> · {{ field.spec.label }}
              {{ field.operationId ? result.operationParameters[field.operationId]?.[field.spec.id] : result.parameters[field.spec.id] }}
            </template> · {{ result.executorLabel }}
          </p>
        </section>

        <section v-if="displayDetails && !historyCompare" class="panel step-detail" aria-label="步骤详情">
          <div class="heading">
            <h2 class="section-title">{{ pinned.length === 2 ? '节点对比' : (selectedData?.label ?? selectedOperation?.label) }}</h2>
            <Button v-if="pinned.length" label="清除节点对比" text size="small" @click="pinned = []" />
          </div>
          <div class="detail-images">
            <div v-for="entry in displayedNodes" :key="entry.port + ':' + entry.data.id">
              <p class="small muted">{{ entry.port }}</p>
              <PipelineDataView :node="entry.data" :registry="registry" :store="store" :refs="refs" show-provenance
                :parameter-values="inspectedValues" :empty="projection?.producers[entry.data.id]
                  ? '待运行 · ' + projection?.graph.find(op => op.id === projection?.producers[entry.data.id])?.label : undefined" />
              <Button v-if="refs[entry.data.id] && entry.data.renderers.length && pinned.length < 2"
                :label="pinned.includes(entry.data.id) ? '移出对比' : '加入对比'" size="small" text @click="pinNode(entry.data.id)" />
            </div>
          </div>
        </section>
      </div>

      <aside v-if="!narrow" class="panel work-inspector" aria-label="检查器">
        <Button :label="inspectorOpen ? '收起检查器' : '展开检查器'" size="small" text :aria-expanded="inspectorOpen" @click="inspectorOpen = !inspectorOpen" />
        <OperationInspector v-if="inspectorOpen" :operation="selectedOperation" :data="selectedData" :step="selectedStep"
          :fields="inspectedFields" :read="readParameter" :field-id="fieldId" :values="inspectedValues" :registry="registry"
          :store="store" :refs="refs" :hint="presentation?.parameterHint ?? parameterIssue" :invalid="!!parameterIssue" @change="changeParameter" />
      </aside>
    </div>

    <Drawer v-if="narrow" :visible="!!drawer" :header="drawer === 'library' ? '算法' : '检查器'"
      :position="drawer === 'library' ? 'left' : 'right'" @update:visible="drawer = undefined">
      <Tree v-if="drawer === 'library'" v-model:expanded-keys="expandedCategories" :selection-keys="selectedAlgorithm"
        :value="tree" selection-mode="single" @node-select="selectAlgorithm" />
      <OperationInspector v-else :operation="selectedOperation" :data="selectedData" :step="selectedStep"
        :fields="inspectedFields" :read="readParameter" :field-id="fieldId" :values="inspectedValues" :registry="registry"
        :store="store" :refs="refs" :hint="presentation?.parameterHint ?? parameterIssue" :invalid="!!parameterIssue" @change="changeParameter" />
    </Drawer>

    <div v-if="journal" class="work-history">
      <Button :label="historyOpen ? '关闭历史' : '运行历史'" outlined size="small" :aria-expanded="historyOpen"
        @click="historyOpen = !historyOpen; if (!historyOpen) historyCompare = undefined" />
      <PipelineHistory v-if="historyOpen && database && artifactCodec" :records="records" :latest-id="last?.id"
        :has-current="!!result" :registry="registry" :database="database" :codec="artifactCodec" @compare="historyCompare = $event" />
    </div>
  </main>
</template>

<style scoped>
.pipeline-workspace { max-width: 1480px; padding: var(--space-3) var(--space-4); }
.work-toolbar { margin-bottom: var(--space-3); padding: var(--space-2); }
.work-toolbar :deep(.p-toolbar-start), .work-toolbar :deep(.p-toolbar-end) { flex-wrap: wrap; gap: var(--space-2); }
.workspace-layout { display: grid; grid-template-columns: var(--library, 190px) minmax(0, 1fr) var(--inspector, 275px); gap: var(--space-2); align-items: start; }
.library-collapsed { --library: 44px; }
.inspector-collapsed { --inspector: 44px; }
.work-library, .work-inspector { padding: var(--space-2); min-width: 0; }
.work-inspector { max-height: 72dvh; overflow: auto; }
.work-library :deep(.p-tree) { padding: 0; }
.work-library :deep(.p-tree-node-content) { padding-inline: var(--space-1); }
.output { display: grid; gap: var(--space-2); min-width: 0; }
.heading { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); }
.comparison, .step-detail { display: grid; gap: var(--space-2); padding: var(--space-3); min-width: 0; }
.comparison-images, .detail-images { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
.current-comparison { display: grid; gap: var(--space-2); }
.detail-images { --preview-height: clamp(100px, 21dvh, 185px); }
.work-history { display: grid; gap: var(--space-2); margin-top: var(--space-3); justify-items: start; }
.work-history :deep(.pipeline-history) { width: 100%; }
@media (max-width: 800px) {
  .workspace-layout { grid-template-columns: minmax(0, 1fr); }
  .pipeline-workspace { padding-inline: var(--space-2); }
}
</style>
