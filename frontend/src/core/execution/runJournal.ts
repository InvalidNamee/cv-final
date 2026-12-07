import { artifactKey, type StoredArtifact } from '../data/artifacts'
import { archiveSample } from '../../samples/storage/categorySamples'
import { cacheGeneration, ClearedExperiment, currentKey, currentPrefix, scopedCacheKey, writeExperiment } from '../data/experimentCache'
import { migrateExperimentData } from '../data/experimentMigration'
import { canonicalSampleId } from '../../samples/storage/userSamples'
import type { ExperimentDatabase } from '../data/experimentDatabase'
import type { DataStore } from '../data/store'
import type { ResolvedPipeline } from '../pipeline/resolve'
import type { DataNode } from '../schema/pipeline'
import type { ExecutionRun, ExecutionStatus } from '../schema/execution'
import type { RunInput, RuntimeValue } from './contracts'
import { readCachedOutputs, type ArtifactDecoder, type SavedOutputs } from './resultCache'

export interface ArtifactCodec {
  encode(value: RuntimeValue): Promise<StoredArtifact>
  decode: ArtifactDecoder
}

export interface SavedStep {
  operationId: string
  label: string
  startedAt: number
  finishedAt?: number
  status: ExecutionStatus
  source?: 'computed' | 'cached'
  error?: string
  views: readonly DataNode[]
  artifacts: SavedOutputs
}

export interface SavedRun extends Pick<ExecutionRun, 'id' | 'algorithmId' | 'algorithmVersion' | 'sampleId'
  | 'sampleName' | 'parameters' | 'operationParameters' | 'executorId' | 'executorLabel' | 'createdAt' | 'finishedAt' | 'error'> {
  status: ExecutionStatus | 'interrupted'
  tabId: string
  categoryId?: string
  generation?: number
  inputs: readonly DataNode[]
  outputs: readonly DataNode[]
  inputArtifacts: SavedOutputs
  parameterLabels: Readonly<Record<string, string>>
  operationLabels: Readonly<Record<string, string>>
  steps: readonly SavedStep[]
}

function tabIdentity() {
  const key = 'cv-experiment-tab'
  try {
    const existing = sessionStorage.getItem(key)
    if (existing) return existing
    const id = crypto.randomUUID()
    sessionStorage.setItem(key, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

const tabId = tabIdentity()
const activeRuns = new Set<string>()
const lockName = (id: string) => 'cv-experiment-run:' + id

function holdRun(id: string) {
  const locks = globalThis.navigator?.locks
  if (!locks) return { ready: Promise.resolve(), release: () => {} }
  let release!: () => void
  let acquired!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  const acquiredLock = new Promise<void>(resolve => { acquired = resolve })
  void locks.request(lockName(id), () => {
    acquired()
    return held
  }).catch(() => acquired())
  return { ready: acquiredLock, release }
}
type Entries = [string, unknown][]

export function createRunJournal(database: ExperimentDatabase, codec: ArtifactCodec, onIssue: () => void, onUpdate?: () => void, categoryId?: string) {
  const unsaved = new Map<string, SavedRun>()
  const key = (run: SavedRun) => currentKey(run.algorithmId, run.categoryId, run.sampleId, run.algorithmVersion, run.executorId)

  async function list(algorithmId: string) {
    const persisted = new Map<string, SavedRun>()
    try {
      await migrateExperimentData(database)
      for (const [storedKey, run] of await database.entries<SavedRun>(currentPrefix(algorithmId))) persisted.set(storedKey, run)
    } catch {
      onIssue()
    }
    for (const [id, run] of unsaved) persisted.set(id, run)
    const locks = await globalThis.navigator?.locks?.query()?.catch(() => undefined)
    const activeElsewhere = new Set(locks?.held?.map(lock => lock.name))
    const generation = await cacheGeneration(database, algorithmId)
    return [...persisted.values()].filter(run => run.algorithmId === algorithmId && (run.generation ?? 0) === generation)
      .map((run): SavedRun => run.status === 'running' && (locks !== undefined || run.tabId === tabId)
          && !activeRuns.has(run.id) && !activeElsewhere.has(lockName(run.id))
        ? { ...run, status: 'interrupted' } : run)
      .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
  }

  function track(run: ExecutionRun, plan: ResolvedPipeline) {
    const { id, algorithmId, algorithmVersion, sampleId, sampleName, parameters, operationParameters,
      executorId, executorLabel, createdAt } = run
    let record: SavedRun = {
      id, algorithmId, algorithmVersion, sampleId, sampleName, parameters, operationParameters, executorId, executorLabel,
      createdAt, tabId, categoryId, status: 'running', steps: [], inputArtifacts: {},
      parameterLabels: Object.fromEntries(plan.algorithm.parameters?.map(spec => [spec.id, spec.label]) ?? []),
      operationLabels: Object.fromEntries([...plan.operations].map(([id, { node, definition }]) =>
        [id, node.label ?? definition.label])),
      inputs: plan.algorithm.pipeline.inputNodeIds.map(node => plan.data.get(node)!),
      outputs: plan.algorithm.pipeline.outputNodeIds.map(node => plan.data.get(node)!),
    }
    const cacheWrites = new Map<string, SavedOutputs>()
    const generation = cacheGeneration(database, algorithmId)
    activeRuns.add(id)
    const lease = holdRun(id)

    async function persist(next: SavedRun, entries: Entries = [], signal?: AbortSignal) {
      try {
        const captured = await generation
        const value = { ...next, generation: captured }
        await writeExperiment(database, algorithmId, captured, [...entries, [key(value), value]], signal)
        record = value
        unsaved.delete(key(value))
        onUpdate?.()
        return true
      } catch (error) {
        if (error instanceof ClearedExperiment) throw error
        if (signal?.aborted) return false
        record = { ...next, generation: await generation.catch(() => next.generation ?? 0) }
        unsaved.set(key(record), record)
        onIssue()
        onUpdate?.()
        return false
      }
    }

    function close() {
      activeRuns.delete(id)
      lease.release()
    }

    return {
      close,
      async checkpoint(outcome: ExecutionRun, signal: AbortSignal) {
        await persist({ ...record, status: 'partial', error: outcome.error, finishedAt: outcome.finishedAt }, [], signal)
      },
      async begin(input: RunInput, store: DataStore) {
        await lease.ready
        try {
          const { sample, entries } = await archiveSample(input, store)
          const canonicalId = await canonicalSampleId(database, sample.id)
          sample.id = canonicalId
          record = { ...record, sampleId: canonicalId }
          const inputIds = Object.fromEntries(sample.resources.map(resource =>
            [plan.algorithm.sampleBindings[resource.role ?? resource.id], resource.artifactId]))
          await persist({ ...record, inputArtifacts: inputIds }, entries)
          return inputIds
        } catch (error) {
          if (error instanceof ClearedExperiment) throw error
          onIssue()
          await persist(record)
          return {}
        }
      },
      async startStep(operationId: string, label: string, views: readonly DataNode[]) {
        await persist({ ...record, status: 'running', steps: [...record.steps.filter(step => step.operationId !== operationId), {
          operationId, label, views, startedAt: performance.now(), status: 'running', artifacts: {},
        }] })
      },
      async readCache(cacheKey: string, outputs: ReadonlyMap<string, DataNode>) {
        try {
          const captured = await generation
          if (await cacheGeneration(database, algorithmId) !== captured) throw new ClearedExperiment()
          return await readCachedOutputs(database, scopedCacheKey(algorithmId, captured, cacheKey), outputs, codec.decode, cacheWrites.get(cacheKey))
        } catch (error) {
          if (error instanceof ClearedExperiment) throw error
          onIssue()
          return undefined
        }
      },
      async saveStep(views: ReadonlyMap<string, DataNode>, values: Readonly<Record<string, RuntimeValue>>,
        ids: SavedOutputs, hit: boolean, cacheKey: string | undefined, signal: AbortSignal) {
        const finishedAt = performance.now()
        const entries: Entries = []
        const artifacts: Record<string, string> = Object.create(null)
        let complete = true
        for (const [port, node] of views) {
          if (!Object.hasOwn(values, port)) continue
          try {
            if (!hit) entries.push([artifactKey(ids[port]), await codec.encode(values[port])])
            artifacts[node.id] = ids[port]
          } catch {
            complete = false
            onIssue()
          }
        }
        signal.throwIfAborted()
        const last = record.steps.at(-1)!
        const step: SavedStep = { ...last, finishedAt, status: 'succeeded', source: hit ? 'cached' : 'computed', artifacts }
        const steps = [...record.steps.slice(0, -1), step]
        const saved = await persist({ ...record, steps }, entries, signal)
        if (!saved && !signal.aborted) {
          record = { ...record, steps: [...steps.slice(0, -1), { ...step, artifacts: hit ? artifacts : {} }] }
          unsaved.set(key(record), record)
        }
        signal.throwIfAborted()
        if (saved && complete && cacheKey && !hit && Object.keys(ids).length === views.size) cacheWrites.set(cacheKey, ids)
      },
      async finish(outcome: ExecutionRun, signal: AbortSignal) {
        try {
          const last = record.steps.at(-1)
          let steps = record.steps
          if (last?.status === 'running') {
            steps = [...steps.slice(0, -1), {
              ...last, finishedAt: performance.now(), status: outcome.status === 'failed' ? 'failed' : 'cancelled', error: outcome.error,
            }]
          }
          const finished = { ...record, status: outcome.status, steps, finishedAt: outcome.finishedAt, error: outcome.error }
          if (finished.status === 'succeeded' && !signal.aborted) {
            const captured = await generation
            const scoped = [...cacheWrites].map(([key, ids]): [string, SavedOutputs] => [scopedCacheKey(algorithmId, captured, key), ids])
            if (!await persist(finished, scoped, signal) && signal.aborted) {
              await persist({ ...finished, status: 'cancelled' })
            }
          } else {
            await persist(signal.aborted ? { ...finished, status: 'cancelled' } : finished)
          }
        } finally {
          close()
        }
      },
    }
  }
  return { list, track }
}

export type RunJournal = ReturnType<typeof createRunJournal>
export type RunTracking = ReturnType<RunJournal['track']>
