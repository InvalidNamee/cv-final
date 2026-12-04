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
import type { Category, CategoryGroup, SampleResource } from '../core/schema/sample'
import PipelineDataView from './PipelineDataView.vue'
import { provideArtifactSelection } from './artifactSelection'
import { matrix, valueAt } from './artifactValues'
import PipelineGraph from './PipelineGraph.vue'
import GlobalControls from './GlobalControls.vue'
import StepExplanation from './StepExplanation.vue'
import CacheManagement from './CacheManagement.vue'
import UserSampleLibrary from '../features/media-input/UserSampleLibrary.vue'
import { cacheGeneration, onCacheCleared } from '../core/data/experimentCache'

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
function algorithmLeaves(category: Category, group: CategoryGroup): TreeNode[] {
  return group.algorithmIds.flatMap(id => {
    const entry = props.registry.algorithm(id)
    const allowed = category.id !== props.categoryId || !source.value
      || props.registry.compatibleAlgorithms(source.value.sample, category.id).some(candidate => candidate.id === id)
    return entry ? [{
      key: category.id + ':' + group.id + ':' + id,
      label: entry.name + (allowed ? '' : '（需换素材）'),
      data: { categoryId: category.id, algorithmId: id },
    }] : []
  })
}
function groupNode(category: Category, group: CategoryGroup): TreeNode {
  return {
    key: category.id + ':' + group.id, label: group.name, selectable: false,
    children: algorithmLeaves(category, group),
  }
}
const tree = computed<TreeNode[]>(() => {
  const categories = props.categoryId
    ? [props.registry.categories.get(props.categoryId)].filter((item): item is Category => !!item)
    : [...props.registry.categories.values()]
  if (props.categoryId) return categories.flatMap(category => category.groups.map(group => groupNode(category, group)))
  return categories.map(category => ({
    key: category.id, label: category.name, selectable: false,
    children: category.groups.map(group => groupNode(category, group)),
  }))
})
const expandedGroups = ref<Record<string, boolean>>(Object.fromEntries(
  (props.categoryId ? [props.registry.categories.get(props.categoryId)] : [...props.registry.categories.values()])
    .filter((category): category is Category => !!category)
    .flatMap(category => [category.id, ...category.groups.map(group => category.id + ':' + group.id)])
    .map(key => [key, true])))
const selectedAlgorithm = computed(() => {
  const selected: Record<string, boolean> = {}
  const categories = props.categoryId
    ? [props.registry.categories.get(props.categoryId)]
    : [...props.registry.categories.values()]
  for (const category of categories) {
    const group = category?.groups.find(item => item.algorithmIds.includes(props.algorithmId))
    if (category && group) selected[category.id + ':' + group.id + ':' + props.algorithmId] = true
  }
  return selected
})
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
let selectionSave: Promise<unknown> | undefined
const savedSamples = shallowRef<readonly SavedSample[]>([])
const saveIssue = ref('')
const restoreIssue = ref('')
const journalIssue = ref('')
const cacheOpen = ref(false)
const stateRevision = ref(0)
const journal = props.database && props.artifactCodec
  ? createRunJournal(props.database, props.artifactCodec, () => {
    journalIssue.value = '部分实验数据仅在当前页面可用，刷新后可能丢失'
  }, () => { stateRevision.value++ }, props.categoryId) : undefined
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
const nextSteps = ref<string[]>(plan?.sequence.map(operation => operation.node.id) ?? [])
let explicitStep = false
let recovery: AbortController | undefined
const restored = shallowRef<SavedRun>()
const statusLabels = { succeeded: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', running: '运行中', partial: '部分完成' }
function selectNode(id: string) {
  selectedId.value = id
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
function clearRun() {
  manager?.clear()
  restored.value = undefined
  explicitStep = false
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
const error = computed(() => definitionError || restoreIssue.value || sampleIssue.value || currentRun.value?.error)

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
    const generation = await cacheGeneration(props.database, props.algorithmId)
    if (signal.aborted || (saved.generation ?? 0) !== generation) {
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
    const issues = checkSample(algorithm.sampleContract, last.sample, props.registry.sampleConstraints)
    if (issues.length) { restoreIssue.value = issues[0]; return }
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
    selectionSave = categorySamples.save(archiveSample(source.value, store)).then(async saved => {
      if (request === selectionRevision && source.value) source.value = { ...source.value, sample: { ...source.value.sample, id: saved.id } }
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
  const request = selectionRevision
  const edited = revision.value
  await selectionSave
  if (request !== selectionRevision || edited !== revision.value) return
  if (!plan || !manager || !parameters || !source.value || restoringMedia.value
      || running.value || sampleIssues.value.length || parameterIssue.value) return
  recovery?.abort()
  restored.value = undefined
  const snapshot = parameters.snapshot()
  submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
  const outcome = await manager.start(plan, source.value, snapshot, operationId)
  if (operationId && currentRun.value?.id === outcome.id && outcome.operationStates[operationId]?.status === 'succeeded') {
    nextSteps.value = nextSteps.value.slice(1)
    selectedId.value = operationId
  }
}

const cacheAlgorithms = [...new Set([...props.registry.categories.values()].flatMap(category => category.algorithmIds))]
  .flatMap(id => { const value = props.registry.algorithm(id); return value ? [{ id, name: value.name }] : [] })
const unsubscribeCache = props.database ? onCacheCleared(props.database, ({ ids }) => {
  if (!ids.includes(props.algorithmId)) return
  recovery?.abort()
  cancelPendingUpdate()
  clearRun()
  journalIssue.value = ''
}) : undefined
function sampleCompatibility(sample: SavedSample) {
  return algorithm ? checkSample(algorithm.sampleContract, sample, props.registry.sampleConstraints)[0] : '无可用算法'
}

onBeforeUnmount(() => {
  unsubscribeCache?.()
  recovery?.abort()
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
        <Button v-if="database" label="缓存管理" size="small" text @click="cacheOpen = true" />
        <Button v-if="narrow" label="算法" size="small" text @click="drawer = 'library'" />
        <Button v-if="narrow" label="全局控件" size="small" text @click="drawer = 'inspector'" />
        <span class="muted small">{{ currentRun?.executorLabel ?? executor?.label }}</span>
      </template>
    </Toolbar>
    <Dialog v-model:visible="cacheOpen" modal header="缓存管理" :style="{ width: 'min(46rem, 94vw)' }">
      <CacheManagement v-if="database && cacheOpen" :database="database" :algorithms="cacheAlgorithms" />
    </Dialog>
    <Dialog v-model:visible="mediaOpen" modal header="选择素材" class="workspace-media"
      :style="{ width: 'min(52rem, 94vw)' }" @after-hide="sampleButton?.querySelector('button')?.focus()">
      <section v-for="input in mediaInputs" :key="input.name">
        <h2 v-if="mediaInputs.length > 1" class="section-title">{{ input.name }}</h2>
        <MediaInput retain-selection :category-id="categoryId" :demo-sample-ids="registry.categories.get(categoryId ?? '')?.demoSampleIds"
          :preferred-sample-ids="algorithm?.defaultSampleIds"
          :selected-label="source?.sample.resources.find(resource => resource.role === input.name)?.metadata.label as string | undefined"
          :selection-reset="mediaReset" @select="selectMedia(input.name, $event)" />
      </section>
      <UserSampleLibrary v-if="database" :database="database" :category-id="categoryId" :selected-id="source?.sample.id"
        :compatible="sampleCompatibility" :refresh-key="stateRevision + savedSamples.length" @choose="restoreMedia" />
    </Dialog>
    <div class="workspace-layout" :class="{ 'library-collapsed': !libraryOpen, 'inspector-collapsed': !inspectorOpen, narrow }">
      <aside v-if="!narrow" class="panel work-library" aria-label="算法栏">
        <Button :label="libraryOpen ? '收起算法栏' : '展开算法栏'" size="small" text :aria-expanded="libraryOpen" @click="libraryOpen = !libraryOpen" />
        <Tree v-if="libraryOpen" v-model:expanded-keys="expandedGroups" :selection-keys="selectedAlgorithm"
          :value="tree" selection-mode="single" @node-select="selectAlgorithm" />
      </aside>
      <div class="output">
        <h1 class="page-title">{{ algorithm?.name ?? '实验工作区' }}</h1>
        <Message v-if="error" severity="error" size="small" role="alert">{{ error }}</Message>
        <PipelineGraph v-if="projection" :projection="projection" :registry="registry" :store="store" :refs="refs"
          :selected="selectedId" :cursor="nextSteps[0]" :states="currentRun?.operationStates" @select="selectNode" />
        <p v-if="saveIssue || restoreIssue || journalIssue" role="status" class="small">{{ restoreIssue || saveIssue || journalIssue }}</p>
        <p class="muted small" aria-live="polite">{{ restored ? '已恢复当前状态 · ' + statusLabels[restored.status] : running ? '正在处理…' : result ? '处理完成' : error ? '处理未完成' : currentRun?.status === 'partial' ? '部分完成' : source ? '待运行' : '请选择图像或选取视频帧' }}</p>
        <section v-if="selectedStep || detailNodes.length" class="panel step-detail" aria-label="步骤详情">
          <h2 class="section-title">{{ selectedData?.label ?? selectedOperation?.label ?? '步骤讲解' }}</h2>
          <StepExplanation v-if="selectedStep" :step="selectedStep" :values="inspectedValues" :registry="registry" :store="store" :refs="refs" />
          <div class="detail-images">
            <div v-for="entry in detailNodes" :key="entry.port + ':' + entry.data.id">
              <p class="small muted">{{ entry.port }}</p>
              <PipelineDataView :node="entry.data" :registry="registry" :store="store" :refs="refs" show-provenance
                :parameter-values="inspectedValues" :empty="projection?.producers[entry.data.id] ? '待运行 · ' + projection?.graph.find(op => op.id === projection?.producers[entry.data.id])?.label : undefined" />
            </div>
          </div>
        </section>
        <section v-if="projection" class="panel comparison" :aria-label="presentation?.comparisonLabel ?? '当前输入与结果'">
          <h2 class="section-title">当前输入与结果</h2>
          <div class="comparison-images">
            <PipelineDataView v-for="node in [...projection.inputs, ...projection.outputs]" :key="node.id" :node="node"
              :store="store" :registry="registry" :refs="refs" />
          </div>
          <p v-if="result" class="muted small result-info">{{ result.sampleName }}<template v-for="field in fields" :key="fieldId(field)"> · {{ field.spec.label }} {{ field.operationId ? result.operationParameters[field.operationId]?.[field.spec.id] : result.parameters[field.spec.id] }}</template> · {{ result.executorLabel }}</p>
        </section>
      </div>
      <aside v-if="!narrow" class="panel work-inspector" aria-label="全局简介与控件">
        <Button :label="inspectorOpen ? '收起全局控件' : '展开全局控件'" size="small" text :aria-expanded="inspectorOpen" @click="inspectorOpen = !inspectorOpen" />
        <GlobalControls v-if="inspectorOpen" :algorithm="algorithm" :projection="projection" :fields="fields" :revision="revision"
          :read="readParameter" :field-id="fieldId" :registry="registry" :store="store" :refs="refs"
          :executor-label="executor?.label" :hint="presentation?.parameterHint ?? parameterIssue" :invalid="!!parameterIssue" @change="changeParameter" />
      </aside>
    </div>
    <Drawer v-if="narrow" :visible="!!drawer" :header="drawer === 'library' ? '算法' : '全局简介与控件'"
      :position="drawer === 'library' ? 'left' : 'right'" @update:visible="drawer = undefined">
      <Tree v-if="drawer === 'library'" v-model:expanded-keys="expandedGroups" :selection-keys="selectedAlgorithm" :value="tree" selection-mode="single" @node-select="selectAlgorithm" />
      <GlobalControls v-else :algorithm="algorithm" :projection="projection" :fields="fields" :revision="revision" :read="readParameter"
        :field-id="fieldId" :registry="registry" :store="store" :refs="refs" :executor-label="executor?.label"
        :hint="presentation?.parameterHint ?? parameterIssue" :invalid="!!parameterIssue" @change="changeParameter" />
    </Drawer>
  </main>
</template>

<style scoped>
.pipeline-workspace { max-width: 1800px; padding: var(--space-3) var(--space-4); }
.work-toolbar { margin-bottom: var(--space-3); padding: var(--space-2); }
.work-toolbar :deep(.p-toolbar-start), .work-toolbar :deep(.p-toolbar-end) { flex-wrap: wrap; gap: var(--space-2); }
.workspace-layout { display: grid; grid-template-columns: var(--library, 190px) minmax(0, 1fr) var(--inspector, 285px); gap: var(--space-3); align-items: start; }
.library-collapsed { --library: 44px; }
.inspector-collapsed { --inspector: 44px; }
.work-library, .work-inspector { padding: var(--space-2); min-width: 0; }
.work-inspector { max-height: 78dvh; overflow: auto; position: sticky; top: calc(var(--nav-height) + 1rem); }
.work-library :deep(.p-tree) { padding: 0; }
.work-library :deep(.p-tree-node-content) { padding-inline: var(--space-1); }
.output { display: grid; gap: var(--space-3); min-width: 0; }
.comparison, .step-detail { display: grid; gap: var(--space-3); padding: var(--space-3); min-width: 0; }
.comparison-images, .detail-images { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); min-width: 0; }
.detail-images > div { min-width: 0; }
.detail-images { --preview-height: clamp(100px, 24dvh, 240px); }
@media (max-width: 800px) {
  .workspace-layout { grid-template-columns: minmax(0, 1fr); }
  .pipeline-workspace { padding-inline: var(--space-2); }
  .comparison-images, .detail-images { grid-template-columns: minmax(0, 1fr); }
}
</style>
