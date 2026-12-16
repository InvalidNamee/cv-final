import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import { cacheGeneration, onCacheCleared } from '../core/data/experimentCache'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { DataStore } from '../core/data/store'
import type { RunInput } from '../core/execution/contracts'
import { restoreRun } from '../core/execution/restoreRun'
import { createRunJournal, type ArtifactCodec, type SavedRun } from '../core/execution/runJournal'
import { createRunManager, stepOrder } from '../core/execution/runManager'
import { createParameterStore, restoreParameterStore, type ParameterField } from '../core/parameters/parameter-store'
import type { ResolvedPipeline } from '../core/pipeline/resolve'
import type { RuntimeRegistry } from '../core/registry/registry'
import type { DataRef } from '../core/schema/data'
import type { ExecutionRun } from '../core/schema/execution'

export const RUN_STATUS_LABELS = {
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
  running: '运行中',
  partial: '部分完成',
} as const

export interface RunStoreOptions {
  algorithmId: string
  version?: string
  categoryId?: string
  executorId: string
  registry: RuntimeRegistry
  store: DataStore
  database?: ExperimentDatabase
  artifactCodec?: ArtifactCodec
  plan?: ResolvedPipeline
  definitionError?: string
}

export interface RunSessionContext {
  source: Ref<RunInput | undefined>
  boundRefs: ComputedRef<Record<string, DataRef>>
  sampleIssues: ComputedRef<readonly string[]>
  restoringMedia: Ref<boolean>
  getSelectionRevision: () => number
  waitForPendingSave: () => Promise<unknown> | undefined
  abortRecovery: () => void
  onStepSucceeded?: (operationId: string) => void
  onRestoreIssue?: (message: string) => void
}

export function resolvePipelineSession(registry: RuntimeRegistry, algorithmId: string, executorId: string, version?: string) {
  try {
    const selectedExecutorId = registry.algorithm(algorithmId, version)?.executorId ?? executorId
    const plan = registry.resolve(algorithmId, selectedExecutorId, version)
    return { plan, definitionError: '' }
  } catch (cause) {
    return { plan: undefined, definitionError: cause instanceof Error ? cause.message : '无法读取流程定义' }
  }
}

export function useRunStore(options: RunStoreOptions, context: RunSessionContext) {
  const { algorithmId, categoryId, executorId, registry, store, database, artifactCodec, plan } = options
  const executor = registry.executors.get(executorId)

  const currentRun = shallowRef<ExecutionRun>()
  const revision = ref(0)
  const stateRevision = ref(0)
  const journalIssue = ref('')
  const restored = shallowRef<SavedRun>()
  const nextSteps = ref<string[]>(plan?.sequence.map(operation => operation.node.id) ?? [])

  let explicitStep = false
  let pendingUpdate: ReturnType<typeof setTimeout> | undefined
  let definitionError = options.definitionError ?? ''

  const journal = database && artifactCodec
    ? createRunJournal(database, artifactCodec, () => {
      journalIssue.value = '部分实验数据仅在当前页面可用，刷新后可能丢失'
    }, () => { stateRevision.value++ }, categoryId)
    : undefined

  let parameters: ReturnType<typeof createParameterStore> | undefined
  let manager: ReturnType<typeof createRunManager> | undefined
  if (plan) {
    try {
      parameters = createParameterStore(plan)
      parameters.snapshot()
      manager = createRunManager(registry, store, executorId, run => { currentRun.value = run }, journal)
    } catch (cause) {
      definitionError = cause instanceof Error ? cause.message : '无法读取流程定义'
    }
  }

  const fields = parameters?.fields ?? []
  const manualFields = fields.filter(field => !field.spec.updatePolicy || field.spec.updatePolicy === 'manual')

  function readParameter(field: ParameterField) {
    void revision.value
    return parameters?.value(field.spec.id, field.operationId)
  }

  let submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))

  function readValues(operationId?: string) {
    void revision.value
    return { ...parameters?.values(), ...parameters?.values(operationId) }
  }

  function cancelPendingUpdate() {
    clearTimeout(pendingUpdate)
    pendingUpdate = undefined
  }

  function clearRun() {
    manager?.clear()
    restored.value = undefined
    explicitStep = false
    const initial = plan?.sequence[0]?.node.id
    if (initial) nextSteps.value = plan!.sequence.map(operation => operation.node.id)
  }

  function setStepCursor(startId?: string) {
    const start = startId ?? plan?.sequence[0]?.node.id
    if (plan && start) {
      explicitStep = true
      nextSteps.value = stepOrder(plan, start)
    }
  }

  const running = computed(() => currentRun.value?.status === 'running')
  const result = computed(() => currentRun.value?.status === 'succeeded' ? currentRun.value : undefined)
  const refs = computed(() => ({
    ...context.boundRefs.value,
    ...Object.fromEntries(Object.entries(currentRun.value?.dataInstances ?? {}).map(([id, output]) => [id, output.dataRef])),
  }))

  const parameterIssue = computed(() => {
    void revision.value
    try {
      parameters?.snapshot()
    } catch (cause) {
      return cause instanceof Error ? cause.message : '请检查参数'
    }
    return ''
  })

  const ready = computed(() => !!plan && !!context.source.value && !context.restoringMedia.value && !running.value
    && !context.sampleIssues.value.length && !parameterIssue.value)

  function fieldId(field: ParameterField) {
    return [algorithmId, field.operationId, field.spec.id].filter(Boolean).join('-')
  }

  function resetParametersForSample() {
    parameters?.reset()
    revision.value++
    submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
  }

  async function recoverPipeline(input: RunInput, inputArtifacts: Readonly<Record<string, string>>, signal: AbortSignal) {
    if (!plan || !manager || !journal || !database || !artifactCodec || context.sampleIssues.value.length) return
    const list = await journal.list(algorithmId)
    for (const saved of list) {
      if (signal.aborted) return
      if (saved.sampleId !== input.sample.id || saved.algorithmVersion !== plan.algorithm.version
          || saved.executorId !== executorId || saved.status === 'running'
          || (saved.categoryId !== undefined && saved.categoryId !== categoryId)) continue
      let candidate
      try {
        candidate = restoreParameterStore(plan, saved)
      } catch {
        continue
      }
      const { run, identities } = await restoreRun(plan, input, candidate.snapshot, saved, database, artifactCodec,
        store, inputArtifacts, signal)
      const generation = await cacheGeneration(database, algorithmId)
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
        const readyNodes = new Set([...Object.keys(run.inputBindings), ...Object.keys(run.dataInstances)])
        const pending = plan.sequence.filter(operation => run.operationStates[operation.node.id].status !== 'succeeded')
        const first = pending.find(operation => operation.definition.inputs.every(port =>
          port.required === false || readyNodes.has(operation.inputs.get(port.id)?.id ?? '')))
        nextSteps.value = first
          ? [first.node.id, ...pending.filter(operation => operation !== first).map(operation => operation.node.id)]
          : []
      }
      return
    }
  }

  function changeParameter(field: ParameterField, value: unknown) {
    if (Object.is(readParameter(field), value)) return
    context.abortRecovery()
    restored.value = undefined
    cancelPendingUpdate()
    parameters?.set(field.spec.id, value, field.operationId)
    revision.value++
    manager?.clear()
    if (!explicitStep) nextSteps.value = plan?.sequence.map(operation => operation.node.id) ?? []
    const policy = field.spec.updatePolicy ?? 'manual'
    if (policy === 'manual' || parameterIssue.value
        || manualFields.some(item => !Object.is(submittedManual.get(item), readParameter(item)))) return
    if (policy === 'immediate') void run()
    else pendingUpdate = setTimeout(() => { void run() }, 300)
  }

  function resetParameters() {
    context.abortRecovery()
    cancelPendingUpdate()
    parameters?.reset()
    revision.value++
    submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
    clearRun()
  }

  async function run(operationId?: string) {
    cancelPendingUpdate()
    const request = context.getSelectionRevision()
    const edited = revision.value
    await context.waitForPendingSave()
    if (request !== context.getSelectionRevision() || edited !== revision.value) return
    if (!plan || !manager || !parameters || !context.source.value || context.restoringMedia.value
        || running.value || context.sampleIssues.value.length || parameterIssue.value) return
    context.abortRecovery()
    restored.value = undefined
    const snapshot = parameters.snapshot()
    submittedManual = new Map(manualFields.map(field => [field, readParameter(field)]))
    const outcome = await manager.start(plan, context.source.value, snapshot, operationId)
    if (operationId && currentRun.value?.id === outcome.id && outcome.operationStates[operationId]?.status === 'succeeded') {
      nextSteps.value = nextSteps.value.slice(1)
      context.onStepSucceeded?.(operationId)
    }
  }

  const unsubscribeCache = database ? onCacheCleared(database, ({ ids }) => {
    if (!ids.includes(algorithmId)) return
    context.abortRecovery()
    cancelPendingUpdate()
    clearRun()
    journalIssue.value = ''
  }) : undefined

  function dispose() {
    unsubscribeCache?.()
    cancelPendingUpdate()
    manager?.clear()
  }

  return {
    executor,
    definitionError,
    hasParameters: !!parameters,
    fields,
    currentRun,
    revision,
    stateRevision,
    journalIssue,
    restored,
    nextSteps,
    running,
    result,
    refs,
    parameterIssue,
    ready,
    fieldId,
    readParameter,
    readValues,
    changeParameter,
    resetParameters,
    resetParametersForSample,
    cancelPendingUpdate,
    clearRun,
    setStepCursor,
    recoverPipeline,
    run,
    dispose,
  }
}
