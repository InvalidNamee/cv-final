import { computed, ref, shallowRef } from 'vue'
import { checkSample } from '../core/compatibility/sample-validator'
import type { ExperimentDatabase } from '../core/data/experimentDatabase'
import type { DataStore } from '../core/data/store'
import type { RunInput } from '../core/execution/contracts'
import type { RuntimeRegistry } from '../core/registry/registry'
import type { Algorithm } from '../core/schema/pipeline'
import type { SampleResource } from '../core/schema/sample'
import { categorySamples as categoryDemoList } from '../samples/definitions/samples'
import { loadDemoImage, type DemoCatalog, type DemoLoader, type DemoPair } from '../samples/definitions/backendDemos'
import { archiveSample, blobIdentity, createCategorySamples, type SavedSample } from '../samples/storage/categorySamples'
import type { MediaSelection } from '../samples/ui/MediaInput.vue'

export interface SampleStoreOptions {
  algorithm?: Algorithm
  categoryId?: string
  registry: RuntimeRegistry
  store: DataStore
  database?: ExperimentDatabase
  loadDemos?: DemoLoader
  onBeforeChange?: () => void
  onApplied?: (args: {
    input: RunInput
    restoredArtifacts?: Readonly<Record<string, string>>
    signal?: AbortSignal
    preserveParameters?: boolean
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

  const demoCatalog = shallowRef<DemoCatalog>()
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
  let historyRecovery: AbortController | undefined

  const mediaInputs = algorithm?.sampleContract.inputs.filter(input => input.schema.type === 'image') ?? []
  const sampleScope = categoryId && mediaInputs.length > 1
    ? categoryId + ':' + mediaInputs.map(input => input.name).join(',') : categoryId
  const categorySamples = database && sampleScope ? createCategorySamples(database, sampleScope) : undefined

  const sampleIssues = computed(() => algorithm && source.value
    ? checkSample(algorithm.sampleContract, source.value.sample, registry.sampleConstraints) : [])
  const sampleIssue = computed(() => {
    if (!source.value) return ''
    return sampleIssues.value[0]?.split('：').at(-1) ?? ''
  })
  const boundRefs = computed(() => Object.fromEntries((source.value?.sample.resources ?? []).map(resource =>
    [algorithm?.sampleBindings[resource.role ?? resource.id], resource.dataRef])))

  function abortRecovery() {
    historyRecovery?.abort()
  }

  function beginMediaRequest() {
    recovery?.abort()
    abortRecovery()
    recovery = new AbortController()
    historyRecovery = new AbortController()
    return recovery.signal
  }

  function notifyApplied(input: RunInput, restoredArtifacts?: Readonly<Record<string, string>>) {
    const signal = historyRecovery?.signal
    options.onApplied?.({ input, restoredArtifacts, signal, preserveParameters: signal?.aborted })
  }

  async function refreshSamples() {
    if (categorySamples) savedSamples.value = await categorySamples.list()
  }

  async function applyDemo(demo: DemoPair, request: number, signal: AbortSignal, remember = false) {
    if (!algorithm) return
    try {
      const blobs = await demo.load(signal)
      if (blobs.length !== mediaInputs.length) throw new Error('素材数量与管线不符')
      const dimensions = await Promise.all(blobs.map(decodeImageDimensions))
      const identities = database ? await Promise.all(blobs.map(blobIdentity)) : undefined
      if (request !== selectionRevision || signal.aborted) return
      const owner = store.createOwner('sample')
      const resources = mediaInputs.map((input, index): SampleResource => {
        const blob = blobs[index]
        const metadata = { source: 'asset', asset: demo.id, label: demo.label, bytes: blob.size, ...dimensions[index] }
        const dataRef = store.put(owner, { schema: input.schema, value: blob, metadata })
        return { id: input.name, role: input.name, type: input.schema.type, schema: input.schema, dataRef, metadata }
      })
      const candidate = { id: 'demo:' + demo.id, name: demo.label, resources, relations: [], tags: [], metadata: {} }
      const issues = checkSample(algorithm.sampleContract, candidate, registry.sampleConstraints)
      if (issues.length) {
        store.release(owner)
        restoreIssue.value = issues[0]
        return
      }
      options.onBeforeChange?.()
      const previous = source.value
      selections.clear()
      for (const resource of resources) selections.set(resource.id, { label: demo.label, resource })
      const next = { owner, sample: candidate }
      source.value = next
      if (previous) store.release(previous.owner)
      const restoredArtifacts = identities && Object.fromEntries(resources.map((resource, index) =>
        [algorithm.sampleBindings[resource.id], identities[index]]))
      if (remember && categorySamples) persistSelection(next, request)
      notifyApplied(next, remember ? undefined : restoredArtifacts)
      if (remember) options.onSampleAccepted?.()
    } catch {
      if (request === selectionRevision && !signal.aborted) {
        restoreIssue.value = (remember ? '样例' : '默认样例') + '加载失败，请点击「选择素材」手动选择'
      }
    }
  }

  async function loadDefaultDemo(request: number, signal: AbortSignal) {
    if (!mediaInputs.length || typeof fetch !== 'function') return
    const pair = demoCatalog.value?.pairs?.[0]
    if (pair) return applyDemo(pair, request, signal)
    if (mediaInputs.length !== 1) return
    const category = categoryId ? registry.categories.get(categoryId) : undefined
    const demo = (demoCatalog.value?.samples ?? categoryDemoList(categoryId, category?.demoSampleIds))
      .find(sample => sample.type === 'image')
    if (demo) await applyDemo({
      id: demo.id, label: demo.name, previews: [],
      load: async signal => [await loadDemoImage(demo, signal)],
    }, request, signal)
  }

  async function selectDemo(pair: DemoPair) {
    const request = ++selectionRevision
    const signal = beginMediaRequest()
    restoringMedia.value = true
    restoreIssue.value = ''
    try {
      await applyDemo(pair, request, signal, true)
    } finally {
      if (request === selectionRevision) restoringMedia.value = false
    }
  }

  function persistSelection(input: RunInput, request: number) {
    if (!categorySamples) return
    selectionSave = categorySamples.save(archiveSample(input, store)).then(async saved => {
      if (request === selectionRevision && source.value) {
        source.value = { ...source.value, sample: { ...source.value.sample, id: saved.id } }
      }
      await refreshSamples()
      if (request === selectionRevision) saveIssue.value = ''
    }).catch(() => {
      if (request === selectionRevision) saveIssue.value = '素材仅在当前页面可用，刷新后可能丢失'
    })
  }

  async function restoreMedia(id?: string) {
    if (!algorithm) return
    const request = ++selectionRevision
    const signal = beginMediaRequest()
    if (id) {
      options.onBeforeChange?.()
      restoringMedia.value = true
      mediaReset.value++
    }
    restoreIssue.value = ''
    try {
      const active = options.loadDemos && !id
        ? options.loadDemos(algorithm, signal).catch(() => undefined) : undefined
      const last = categorySamples ? await categorySamples.get(id) : undefined
      if (request !== selectionRevision || signal.aborted) return
      if (active) {
        const catalog = await active
        if (request !== selectionRevision || signal.aborted) return
        demoCatalog.value = catalog
      }
      if (!last) {
        if (!id && active && !demoCatalog.value && !algorithm.defaultSampleIds.length) {
          restoreIssue.value = '无法读取本地后端样例，请启动服务后重试或手动选择素材'
          return
        }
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
        notifyApplied(next, artifacts)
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
    abortRecovery()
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
    if (source.value && !sampleIssues.value.length) persistSelection(source.value, request)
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
    abortRecovery()
    selectionRevision++
    if (source.value) store.release(source.value.owner)
  }

  return {
    source,
    demoCatalog,
    selectDemo,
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
