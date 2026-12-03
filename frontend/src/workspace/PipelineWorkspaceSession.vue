<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { renderToString } from 'katex'
import 'katex/dist/katex.min.css'
import Button from 'primevue/button'
import Message from 'primevue/message'
import MediaInput, { type MediaSelection } from '../features/media-input/MediaInput.vue'
import { archiveSample, createCategorySamples, type SavedSample } from '../core/data/categorySamples'
import { createDataStore } from '../core/data/store'
import { createRunJournal } from '../core/execution/runJournal'
import { createRunManager } from '../core/execution/runManager'
import type { RunInput } from '../core/execution/contracts'
import { createParameterStore, formatTemplate, type ParameterField } from '../core/pipeline/parameters'
import { projectPipeline } from '../core/pipeline/projection'
import { checkSample, type ResolvedPipeline } from '../core/pipeline/resolve'
import type { ExecutionRun } from '../core/schema/execution'
import type { SampleResource } from '../core/schema/sample'
import PipelineDataView from './PipelineDataView.vue'
import PipelineExplainer from './PipelineExplainer.vue'
import PipelineHistory from './PipelineHistory.vue'

import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps>()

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
  }, () => { historyRevision.value++ }) : undefined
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
const presentation = algorithm?.presentation
const mediaInputs = algorithm?.sampleContract.inputs.filter(input => input.schema.type === 'image') ?? []
const fields = parameters?.fields ?? []
const manualFields = fields.filter(field => !field.spec.updatePolicy || field.spec.updatePolicy === 'manual')
let submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
let pendingUpdate: ReturnType<typeof setTimeout> | undefined
const projection = plan ? projectPipeline(plan) : undefined
const steps = projection?.steps ?? []
const activeId = ref(steps[0]?.id)
const active = computed(() => steps.find(step => step.id === activeId.value))

const running = computed(() => currentRun.value?.status === 'running')
const result = computed(() => currentRun.value?.status === 'succeeded' ? currentRun.value : undefined)
const boundRefs = computed(() => Object.fromEntries((source.value?.sample.resources ?? []).map(resource =>
  [algorithm?.sampleBindings[resource.role ?? resource.id], resource.dataRef])))
const refs = computed(() => ({
  ...boundRefs.value,
  ...Object.fromEntries(Object.entries(result.value?.dataInstances ?? {}).map(([id, output]) => [id, output.dataRef])),
}))
const inspectedValues = computed(() => {
  void revision.value
  return { ...parameters?.values(), ...parameters?.values(active.value?.operationId) }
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

function mediaTarget(index: number) {
  return props.algorithmId + '-video' + (index ? '-' + index : '')
}

async function restoreMedia(id?: string) {
  if (!categorySamples || !algorithm) return
  const request = ++selectionRevision
  if (id) {
    cancelPendingUpdate()
    manager?.clear()
    restoringMedia.value = true
    mediaReset.value++
  }
  restoreIssue.value = ''
  try {
    const last = await categorySamples.get(id)
    if (!last || request !== selectionRevision) return
    manager?.clear()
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
    if (id && !sampleIssues.value.length) {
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
  const request = ++selectionRevision
  cancelPendingUpdate()
  restoringMedia.value = false
  restoreIssue.value = ''
  manager?.clear()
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
  cancelPendingUpdate()
  parameters?.set(field.spec.id, value, field.operationId)
  revision.value++
  manager?.clear()
  const policy = field.spec.updatePolicy ?? 'manual'
  if (policy === 'manual' || parameterIssue.value
      || manualFields.some(field => !Object.is(submittedManual.get(field), readParameter(field)))) return
  if (policy === 'immediate') run()
  else pendingUpdate = setTimeout(run, 300)
}

function control(field: ParameterField) {
  return field.spec.control && props.registry.controls.get(field.spec.control.controlId)?.component
}

function fieldId(field: ParameterField) {
  return [props.algorithmId, field.operationId, field.spec.id].filter(Boolean).join('-')
}

function run() {
  cancelPendingUpdate()
  if (!plan || !manager || !parameters || !source.value || restoringMedia.value
      || running.value || sampleIssues.value.length || parameterIssue.value) return
  const snapshot = parameters.snapshot()
  submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
  void manager.start(plan, source.value, snapshot)
}

onBeforeUnmount(() => {
  selectionRevision++
  cancelPendingUpdate()
  manager?.clear()
  if (source.value) store.release(source.value.owner)
})
</script>

<template>
  <main class="page pipeline-workspace">
    <header class="heading">
      <h1 class="display-title">{{ algorithm?.name ?? '实验工作区' }}</h1>
      <span class="muted small">{{ currentRun?.executorLabel ?? executor?.label }}</span>
    </header>
    <div class="workspace-layout">
      <aside class="controls panel" aria-label="实验控件">
        <section v-for="(input, index) in mediaInputs" :key="input.name">
          <h2 class="section-title">{{ mediaInputs.length === 1 ? '素材' : (plan?.data.get(algorithm?.sampleBindings[input.name] ?? '')?.label ?? input.name) }}</h2>
          <MediaInput :player-target="'#' + mediaTarget(index)" :preferred-sample-ids="algorithm?.defaultSampleIds"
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
        <p v-if="saveIssue || restoreIssue || journalIssue" role="status" class="small">{{ restoreIssue || saveIssue || journalIssue }}</p>
        <section v-if="fields.length">
          <h2 class="section-title">{{ presentation?.parameterHeading ?? '参数' }}</h2>
          <div class="parameters">
            <label v-for="field in fields" :key="fieldId(field)">
              <span class="small">{{ field.operationLabel ? field.operationLabel + ' · ' : '' }}{{ field.spec.label }}</span>
              <component :is="control(field)" :input-id="fieldId(field)" :spec="field.spec"
                :model-value="readParameter(field)" @update:model-value="changeParameter(field, $event)" />
            </label>
          </div>
          <p v-if="presentation?.parameterHint || parameterIssue" class="small" :class="parameterIssue ? 'invalid' : 'muted'">
            {{ presentation?.parameterHint ?? (parameterIssue && '请检查参数取值') }}
          </p>
        </section>
        <Button :label="presentation?.runLabel ?? '运行'" :loading="running"
          :disabled="!plan || !source || restoringMedia || !!sampleIssues.length || !!parameterIssue" @click="run" />
        <Button v-if="journal" :label="historyOpen ? '关闭历史' : '运行历史'" outlined
          :aria-expanded="historyOpen" @click="historyOpen = !historyOpen" />
        <Message v-if="error" severity="error" size="small" role="alert">{{ error }}</Message>
        <p class="muted small" aria-live="polite">
          {{ running ? '正在准备或处理素材…' : result ? '处理完成' : error ? '处理未完成' : source ? '素材已选择' : '请选择图像或选取视频帧' }}
        </p>
      </aside>

      <div class="output" v-if="projection">
        <nav v-if="steps.length" class="panel pipeline" :aria-label="presentation?.flowLabel ?? '处理流程'">
          <h2 class="section-title">处理流程</h2>
          <ol>
            <li v-for="step in steps" :key="step.id">
              <Button :label="step.label" size="small" :outlined="activeId !== step.id"
                :severity="activeId === step.id ? undefined : 'secondary'"
                :aria-pressed="activeId === step.id" @click="activeId = step.id" />
            </li>
          </ol>
        </nav>

        <div v-for="(input, index) in mediaInputs" :id="mediaTarget(index)" :key="input.name" class="video-target"></div>
        <section class="panel comparison" :aria-label="presentation?.comparisonLabel ?? '输入与结果'">
          <div class="comparison-images">
            <PipelineDataView v-for="node in projection.inputs" :key="'input:' + node.id" :node="node" :store="store"
              :registry="registry" :refs="refs" empty="选择样例或打开文件" />
            <PipelineDataView v-for="node in projection.outputs" :key="'output:' + node.id" :node="node" :store="store"
              :registry="registry" :refs="refs" />
          </div>
          <p v-if="result" class="muted small result-info">
            {{ result.sampleName }}<template v-for="field in fields" :key="fieldId(field)"> ·
              {{ field.operationLabel ? field.operationLabel + ' ' : '' }}{{ field.spec.label }}
              {{ field.operationId ? result.operationParameters[field.operationId]?.[field.spec.id] : result.parameters[field.spec.id] }}
            </template> · {{ result.executorLabel }}
          </p>
        </section>

        <PipelineHistory v-if="historyOpen && journal && database && artifactCodec" :algorithm-id="algorithmId"
          :revision="historyRevision" :journal="journal" :database="database" :codec="artifactCodec" :registry="registry" />
        <section v-if="active" class="panel step-detail" aria-label="步骤详情">
          <h2 class="section-title">{{ active.label }}</h2>
          <p v-if="active.presentation.description" class="muted">{{ active.presentation.description }}</p>
          <p v-if="active.nodes.some(node => node.renderers.some(renderer => renderer.source === 'teaching-preview'))"
            class="muted small">{{ presentation?.teachingPreviewLabel ?? '教学预览' }}</p>
          <div v-if="active.nodes.length" class="detail-images">
            <PipelineDataView v-for="node in active.nodes" :key="node.id" :node="node" :registry="registry"
              :store="store" :refs="refs" :provenance="boundRefs[node.id] ? '输入素材' : undefined" show-provenance />
          </div>
          <PipelineExplainer v-for="explainer in active.explainers" :key="explainer.explainerId"
            :config="explainer" :registry="registry" :store="store" :refs="refs" :parameters="inspectedValues" />
          <figure v-for="formula in active.presentation.formulas" :key="formula.label" class="formula">
            <figcaption class="small muted">{{ formula.label }}</figcaption>
            <div v-html="renderToString(formatTemplate(formula.latex, inspectedValues), { throwOnError: false })"></div>
          </figure>
          <div v-for="code in active.presentation.codeTemplates" :key="code.label" class="code">
            <h3 class="small">{{ code.label }}</h3>
            <pre><code>{{ formatTemplate(code.source, inspectedValues) }}</code></pre>
          </div>
        </section>
      </div>
    </div>
  </main>
</template>

<style scoped>
.pipeline-workspace { max-width: 1340px; padding-block: var(--space-5); }
.heading { display: flex; align-items: baseline; gap: var(--space-4); margin-bottom: var(--space-4); }
.heading .display-title { font-size: clamp(1.85rem, 3.5vw, 2.8rem); }
.workspace-layout { display: grid; grid-template-columns: minmax(240px, 290px) minmax(0, 1fr); gap: var(--space-4); }
.controls { display: grid; gap: var(--space-4); align-content: start; align-self: start; padding: var(--space-4); }
.controls section, .output { display: grid; gap: var(--space-3); min-width: 0; }
.controls :deep(.p-fileupload-basic) { flex-wrap: wrap; }
.parameters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
.parameters label { display: grid; gap: var(--space-1); min-width: 0; }
.parameters :deep(input) { min-width: 0; }
.invalid { color: var(--color-primary-hover); }
.pipeline, .comparison, .step-detail { display: grid; gap: var(--space-3); padding: var(--space-4); min-width: 0; }
.pipeline ol { display: flex; flex-wrap: wrap; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
.pipeline li { display: flex; align-items: center; gap: var(--space-2); }
.pipeline li:not(:last-child)::after { content: '›'; color: var(--color-control); }
.comparison-images, .detail-images { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
.detail-images { --preview-height: clamp(120px, 22dvh, 200px); }
.formula { overflow-x: auto; }
.formula figcaption, .code h3 { margin-bottom: var(--space-1); }
.code pre { margin: 0; padding: var(--space-3); overflow-x: auto; border-radius: var(--radius-sm); background: var(--color-stage); }
.result-info { overflow-wrap: anywhere; }
.video-target:empty { display: none; }
@media (max-width: 800px) {
  .workspace-layout { grid-template-columns: minmax(0, 1fr); }
  .pipeline-workspace { padding-inline: var(--space-3); }
}
@media (max-width: 520px) {
  .heading { flex-wrap: wrap; gap: var(--space-1) var(--space-3); }
  .comparison-images, .detail-images { grid-template-columns: minmax(0, 1fr); }
}
</style>
