import type { RunInput } from '../execution/contracts'
import type { Sample, SampleResource } from '../schema/sample'
import { artifactKey, encodeBlob, type StoredArtifact } from './artifacts'
import type { ExperimentDatabase } from './experimentDatabase'
import type { DataStore } from './store'

export interface SavedSample extends Omit<Sample, 'resources'> {
  resources: readonly (Omit<SampleResource, 'dataRef'> & { artifactId: string })[]
}

export async function blobIdentity(blob: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return 'blob:' + blob.type + ':' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function archiveSample(input: RunInput, store: DataStore) {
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
  const prefix = 'category-sample:' + category + ':'
  const selectedKey = 'category-selected:' + category
  const writes = categoryWrites.get(database) ?? new Map<string, Promise<void>>()
  categoryWrites.set(database, writes)

  function save(archived: Promise<Awaited<ReturnType<typeof archiveSample>>>, remember = true) {
    // Attach a handler while waiting for any preceding selection to finish.
    void archived.catch(() => {})
    const write = Promise.resolve(writes.get(category)).then(async () => {
      const { sample, entries } = await archived
      const records: [string, unknown][] = [...entries, [prefix + sample.id, sample]]
      if (remember) records.push([selectedKey, sample.id])
      await database.write(records)
      return sample
    })
    writes.set(category, write.then(() => {}, () => {}))
    return write
  }

  return {
    save,
    async list() {
      await writes.get(category)
      return database.list<SavedSample>(prefix)
    },
    async get(id?: string) {
      await writes.get(category)
      const selected = id ?? await database.read<string>(selectedKey)
      if (selected === undefined) return
      const sample = await database.read<SavedSample>(prefix + selected)
      if (!sample) throw new Error('已保存素材不可用')
      const resources = await Promise.all(sample.resources.map(async ({ artifactId, ...resource }) => {
        const artifact = await database.read<StoredArtifact>(artifactKey(artifactId))
        if (artifact?.kind !== 'blob' || !(artifact.blob instanceof Blob)) throw new Error('已保存素材不可用')
        return { resource, artifactId, blob: artifact.blob, schema: artifact.schema }
      }))
      return { sample, resources }
    },
    remember: (id: string) => database.write([[selectedKey, id]]),
  }
}
