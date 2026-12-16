import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { experimentDatabase } from '../app/experimentDatabase'
import { currentKey, onCacheCleared } from '../core/data/experimentCache'
import type { ExecutionRun } from '../core/schema/execution'
import { artifactKey, type StoredArtifact } from '../core/data/artifacts'
import type { SavedRun } from '../core/execution/runJournal'
import { PYTHON_BACKEND } from '../executors/backend/spec'
import type { WorkspaceProps } from './workspaceProps'

export interface ComparisonProps {
  sampleId?: string
  run?: Pick<ExecutionRun, 'algorithmId' | 'status' | 'sampleId'>
  output?: unknown
  registry: WorkspaceProps['registry']
}

interface ComparisonConfig {
  models: readonly { id: string; name: string }[]
  category: string
  schema: string
  outputId: string
}

async function savedOutput<T>(sampleId: string, algorithm: string, version: string, config: ComparisonConfig) {
  const key = currentKey(algorithm, config.category, sampleId, version, PYTHON_BACKEND.id)
  const run = await experimentDatabase.read<SavedRun>(key)
  if (run?.status !== 'succeeded' || run.sampleId !== sampleId || run.algorithmVersion !== version) return
  const id = run.steps.find(step => step.status === 'succeeded' && step.artifacts[config.outputId])?.artifacts[config.outputId]
  if (!id) return
  const artifact = await experimentDatabase.read<StoredArtifact>(artifactKey(id))
  if (artifact?.kind !== 'json' || artifact.schema.type !== config.schema) return
  return artifact.value as T
}

export function useModelComparison<T>(props: ComparisonProps, config: ComparisonConfig) {
  const { models } = config
  type Results = Partial<Record<string, T>>
  const results = shallowRef<Results>({})
  const revision = shallowRef(0)
  onBeforeUnmount(onCacheCleared(experimentDatabase, ({ ids }) => {
    if (models.some(model => ids.includes(model.id))) revision.value++
  }))

  watch([() => props.sampleId, revision], async ([sampleId], _, onCleanup) => {
    results.value = {}
    if (!sampleId) return
    let stale = false
    onCleanup(() => { stale = true })
    await Promise.all(models.map(async ({ id }) => {
      const version = props.registry.algorithm(id)?.version
      if (!version) return
      const saved = await savedOutput<T>(sampleId, id, version, config).catch(() => undefined)
      if (!stale && saved && !(id in results.value)) results.value = { ...results.value, [id]: saved }
    }))
  }, { immediate: true })

  watch(() => [props.run, props.output, props.sampleId] as const, ([run, output, sampleId]) => {
    if (!run || run.sampleId !== sampleId || !models.some(model => model.id === run.algorithmId)) return
    const result = run.status === 'succeeded' ? output as T : undefined
    results.value = { ...results.value, [run.algorithmId]: result }
  }, { immediate: true })

  const cards = computed(() => models.map(model => ({ ...model, result: results.value[model.id] })))
  const present = computed(() => cards.value.find(card => card.result))
  const missing = computed(() => cards.value.find(card => !card.result))

  return { cards, present, missing }
}
