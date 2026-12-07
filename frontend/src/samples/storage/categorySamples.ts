import type { RunInput } from '../../core/execution/contracts'
import type { Sample, SampleResource } from '../../core/schema/sample'
import { artifactKey, encodeBlob, type StoredArtifact } from '../../core/data/artifacts'
import type { ExperimentDatabase } from '../../core/data/experimentDatabase'
import type { DataStore } from '../../core/data/store'
import { canonicalSampleId, createUserSamples, migrateUserSamples, saveUserSample } from './userSamples'

export interface SavedSample extends Omit<Sample, 'resources'> {
  resources: readonly (Omit<SampleResource, 'dataRef'> & { artifactId: string })[]
}

export interface ArchivedSample {
  sample: SavedSample
  entries: [string, StoredArtifact][]
}

export async function blobIdentity(blob: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return 'blob:' + blob.type + ':' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function archiveSample(input: RunInput, store: DataStore): Promise<ArchivedSample> {
  const values = input.sample.resources.map(({ dataRef, ...resource }) => ({ resource, data: store.read(dataRef) }))
  const entries: [string, StoredArtifact][] = []
  const resources = await Promise.all(values.map(async ({ resource, data }) => {
    const artifact = encodeBlob(data)
    if (artifact?.kind !== 'blob') throw new Error('无法保存该素材')
    const artifactId = await blobIdentity(artifact.blob)
    entries.push([artifactKey(artifactId), artifact])
    return { ...resource, artifactId }
  }))
  return { sample: { ...input.sample, resources }, entries }
}

const categoryWrites = new WeakMap<ExperimentDatabase, Map<string, Promise<void>>>()

export function createCategorySamples(database: ExperimentDatabase, categoryId: string) {
  const category = encodeURIComponent(categoryId)
  const selectedKey = 'category-selected:' + category
  const writes = categoryWrites.get(database) ?? new Map<string, Promise<void>>()
  categoryWrites.set(database, writes)

  function save(archived: Promise<Awaited<ReturnType<typeof archiveSample>>>, remember = true) {
    // Attach a handler while waiting for any preceding selection to finish.
    void archived.catch(() => {})
    const write = Promise.resolve(writes.get(category)).then(async () => {
      const { sample, entries } = await archived
      await migrateUserSamples(database)
      return saveUserSample(database, sample, entries, Date.now(), remember ? selectedKey : undefined)
    })
    writes.set(category, write.then(() => {}, () => {}))
    return write
  }

  return {
    save,
    async list() {
      await writes.get(category)
      return createUserSamples(database).list()
    },
    async get(id?: string) {
      await writes.get(category)
      await migrateUserSamples(database)
      const selected = id ?? await database.read<string>(selectedKey)
      if (selected === undefined) return
      return createUserSamples(database).get(selected)
    },
    async remember(id: string) { await createUserSamples(database).touch(await canonicalSampleId(database, id), selectedKey) },
  }
}
