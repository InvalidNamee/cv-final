import { computed, ref, shallowRef } from 'vue'
import { checkSample } from '../core/compatibility/sample-validator'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { DataStore } from '../core/data/store'
import type { RunInput } from '../core/execution/contracts'
import type { RuntimeRegistry } from '../core/registry/registry'
import type { Algorithm } from '../core/schema/pipeline'
import type { SampleResource } from '../core/schema/sample'
import { categorySamples as categoryDemoList } from '../samples/definitions/samples'
import { archiveSample, createCategorySamples, type SavedSample } from '../samples/storage/categorySamples'
import type { MediaSelection } from '../samples/ui/MediaInput.vue'

export interface SampleStoreOptions {
  algorithm?: Algorithm
  categoryId?: string
  registry: RuntimeRegistry
  store: DataStore
  database?: ExperimentDatabase
  onBeforeChange?: () => void
  onApplied?: (args: {
    input: RunInput
    restoredArtifacts?: Readonly<Record<string, string>>
    signal?: AbortSignal
  }) => void
  onSampleAccepted?: () => void
}

async function decodeImageDimensions(blob: Blob): Promise<{ width?: number; height?: number }> {
  if (typeof createImageBitmap !== 'function') return {}
  const bitmap = await createImageBitmap(blob)
  try {
    return { width: bitmap.width, height: bitmap.height }
  } finally {
    bitmap.close()
  }
}

export function useSampleStore(options: SampleStoreOptions) {
  const { algorithm, categoryId, registry, store, database } = options

  const source = shallowRef<RunInput>()
  const selections = new Map<string, { resource: SampleResource; label: string }>()
  const mediaReset = ref(0)
  const restoringMedia = ref(false)
  const savedSamples = shallowRef<readonly SavedSample[]>([])
  const saveIssue = ref('')
  const restoreIssue = ref('')

  let selectionRevision = 0
  let selectionSave: Promise<unknown> | undefined
  let recovery: AbortController | undefined

  const mediaInputs = algorithm?.sampleContract.inputs.filter(input => input.schema.type === 'image') ?? []
  const categorySamples = database && categoryId ? createCategorySamples(database, categoryId) : undefined

  const sampleIssues = computed(() => algorithm && source.value
    ? checkSample(algorithm.sampleContract, source.value.sample, registry.sampleConstraints) : [])
  const sampleIssue = computed(() => {
    if (!source.value) return ''
    return sampleIssues.value[0]?.split('：').at(-1) ?? ''
  })
  const boundRefs = computed(() => Object.fromEntries((source.value?.sample.resources ?? []).map(resource =>
    [algorithm?.sampleBindings[resource.role ?? resource.id], resource.dataRef])))

  function abortRecovery() {
    recovery?.abort()
  }

  async function refreshSamples() {
    if (categorySamples) savedSamples.value = await categorySamples.list()
  }

  async function loadDefaultDemo(request: number, signal: AbortSignal) {
    if (!algorithm || !mediaInputs.length || typeof fetch !== 'function') return
    const category = categoryId ? registry.categories.get(categoryId) : undefined
    const demos = categoryDemoList(categoryId, category?.demoSampleIds)
      .filter(sample => sample.type === 'image')
    if (!demos.length) return
    const role = mediaInputs[0].name
    const targetInput = mediaInputs[0]
    const demo = demos[0]
    try {
      const response = await fetch(demo.url, { signal })
      if (!response.ok) throw new Error('demo fetch failed')
      const blob = await response.blob()
      const dims = await decodeImageDimensions(blob)
      if (request !== selectionRevision || signal.aborted) return
      const metadata: Record<string, unknown> = {
        source: 'asset',
        asset: demo.id,
        label: demo.name,
        bytes: blob.size,
        ...dims,
      }
      const owner = store.createOwner('sample')
      const dataRef = store.put(owner, { schema: targetInput.schema, value: blob, metadata })
      const resource: SampleResource = {
        id: role,
        role,
        type: targetInput.schema.type,
        schema: targetInput.schema,
        dataRef,
        metadata,
      }
      const candidateSample = {
        id: 'demo:' + demo.id,
        name: demo.name,
        resources: [resource],
        relations: [],
        tags: [],
        metadata: {},
      }
      const issues = checkSample(algorithm.sampleContract, candidateSample, registry.sampleConstraints)
      if (issues.length) {
        store.release(owner)
        restoreIssue.value = issues[0]
        return
      }
      options.onBeforeChange?.()
      const previous = source.value
      selections.clear()
      selections.set(role, { label: demo.name, resource })
      const next: RunInput = { owner, sample: candidateSample }
      source.value = next
      if (previous) store.release(previous.owner)
      if (!signal.aborted) {
        options.onApplied?.({ input: next, signal })
      }
    } catch {
      if (request === selectionRevision && !signal.aborted) {
        restoreIssue.value = '默认样例加载失败，请点击「选择素材」手动选择'
      }
    }
  }

  async function restoreMedia(id?: string) {
    if (!algorithm) return
    const request = ++selectionRevision
    recovery?.abort()
    recovery = new AbortController()
    const { signal } = recovery
    if (id) {
      options.onBeforeChange?.()
      restoringMedia.value = true
      mediaReset.value++
    }
    restoreIssue.value = ''
    try {
      const last = categorySamples ? await categorySamples.get(id) : undefined
      if (request !== selectionRevision || signal.aborted) return
      if (!last) {
        if (!id) await loadDefaultDemo(request, signal)
        return
      }
      const issues = checkSample(algorithm.sampleContract, last.sample, registry.sampleConstraints)
      if (issues.length) {
        restoreIssue.value = issues[0]
        return
      }
      options.onBeforeChange?.()
      const previous = source.value
      const owner = store.createOwner('sample')
      selections.clear()
      const resources = last.resources.map(({ resource, blob, schema }) => {
        const dataRef = store.put(owner, { value: blob, schema, metadata: resource.metadata })
        const restoredResource = { ...resource, dataRef }
        const label = typeof resource.metadata.label === 'string' ? resource.metadata.label : last.sample.name
        selections.set(resource.role ?? resource.id, { resource: restoredResource, label })
        return restoredResource
      })
      const next: RunInput = { owner, sample: { ...last.sample, resources } }
      source.value = next
      if (previous) store.release(previous.owner)
      if (!signal.aborted) {
        const artifacts = Object.fromEntries(last.resources.map(({ resource, artifactId }) =>
          [algorithm.sampleBindings[resource.role ?? resource.id], artifactId]))
        options.onApplied?.({ input: next, restoredArtifacts: artifacts, signal })
      }
      if (id && !sampleIssues.value.length && categorySamples) {
        options.onSampleAccepted?.()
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

  function selectMedia(role: string, selection: MediaSelection | null) {
    if (!selection) return
    const request = ++selectionRevision
    recovery?.abort()
    options.onBeforeChange?.()
    restoringMedia.value = false
    restoreIssue.value = ''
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
        selections.set(role, {
          label: selection.label,
          resource: {
            id: role,
            role,
            type: resource.schema.type,
            schema: resource.schema,
            dataRef,
            metadata,
          },
        })
      }
      const items = [...selections.values()]
      source.value = {
        owner,
        sample: {
          id: crypto.randomUUID(),
          name: items.map(item => item.label).join(' · '),
          resources: items.map(item => item.resource),
          relations: [],
          tags: [],
          metadata: {},
        },
      }
    }
    if (previous) store.release(previous.owner)
    if (source.value && !sampleIssues.value.length) options.onSampleAccepted?.()
    if (categorySamples && selection && source.value && !sampleIssues.value.length) {
      selectionSave = categorySamples.save(archiveSample(source.value, store)).then(async saved => {
        if (request === selectionRevision && source.value) {
          source.value = { ...source.value, sample: { ...source.value.sample, id: saved.id } }
        }
        await refreshSamples()
        if (request === selectionRevision) saveIssue.value = ''
      }).catch(() => {
        if (request === selectionRevision) saveIssue.value = '素材仅在当前页面可用，刷新后可能丢失'
      })
    }
  }

  function sampleCompatibility(sample: SavedSample) {
    return algorithm ? checkSample(algorithm.sampleContract, sample, registry.sampleConstraints)[0] : '无可用算法'
  }

  function init() {
    if (categorySamples) void refreshSamples().catch(() => { restoreIssue.value = '无法读取已保存素材' })
    return restoreMedia()
  }

  function dispose() {
    recovery?.abort()
    selectionRevision++
    if (source.value) store.release(source.value.owner)
  }

  return {
    source,
    selections,
    mediaInputs,
    mediaReset,
    restoringMedia,
    savedSamples,
    saveIssue,
    restoreIssue,
    sampleIssues,
    sampleIssue,
    boundRefs,
    getSelectionRevision: () => selectionRevision,
    waitForPendingSave: () => selectionSave,
    abortRecovery,
    refreshSamples,
    restoreMedia,
    selectMedia,
    sampleCompatibility,
    init,
    dispose,
  }
}
