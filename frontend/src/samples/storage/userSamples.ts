import { artifactKey, type StoredArtifact } from '../../core/data/artifacts'
import type { ExperimentDatabase } from '../../core/data/experimentDatabase'
import type { SavedSample } from './categorySamples'
import { SAMPLES } from '../definitions/samples'

export interface UserSample extends SavedSample {
  lastUsedAt: number
  thumbnailArtifactId?: string
}

const userPrefix = 'user-sample:v2:'
const demoPrefix = 'demo-sample:v2:'
const aliasPrefix = 'sample-alias:v2:'
const queues = new WeakMap<ExperimentDatabase, Promise<unknown>>()
const migrations = new WeakMap<ExperimentDatabase, Promise<Record<string, string>>>()

function serialize<T>(database: ExperimentDatabase, work: () => Promise<T>) {
  const pending = Promise.resolve(queues.get(database)).then(work)
  queues.set(database, pending.catch(() => {}))
  return pending
}

export function isDemoSample(sample: SavedSample) {
  return sample.resources.length > 0 && sample.resources.every(resource =>
    ['asset', 'video-frame'].includes(String(resource.metadata.source))
      && SAMPLES.some(demo => demo.id === resource.metadata.asset))
}

export function sampleStorageKey(sample: SavedSample) {
  return (isDemoSample(sample) ? demoPrefix : userPrefix) + sample.id
}

export async function canonicalSampleId(database: ExperimentDatabase, oldId: string) {
  return await database.read<string>(aliasPrefix + encodeURIComponent(oldId)) ?? oldId
}

async function stableId(sample: SavedSample) {
  if (/^media:[a-f0-9]{64}$/.test(sample.id)) return sample.id
  const identities = sample.resources.map(resource => {
    const meta = resource.metadata
    const source = String(meta.source ?? 'unknown')
    return [resource.role ?? resource.id, resource.artifactId, source,
      meta.asset ?? '', source === 'video-frame' ? [meta.sourceName ?? meta.label ?? sample.name, meta.time] : '',
      !['local-file', 'video-frame'].includes(source) && !isDemoSample(sample) ? sample.id : '']
  })
  const bytes = new TextEncoder().encode(JSON.stringify(identities))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return 'media:' + Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function saveUserSample(database: ExperimentDatabase, sample: SavedSample,
  entries: readonly (readonly [string, unknown])[], usedAt: number, selectedKey?: string) {
  const id = await stableId(sample)
  const saved: UserSample = { ...sample, id, lastUsedAt: usedAt }
  const key = sampleStorageKey(saved)
  await database.atomic(records => {
    const request = records.get(key)
    request.onsuccess = () => {
      const previous = request.result as UserSample | undefined
      const newer = previous && previous.lastUsedAt > usedAt
      const next = newer ? previous : { ...saved, thumbnailArtifactId: previous?.thumbnailArtifactId }
      for (const [entryKey, value] of entries) records.put(value, entryKey)
      records.put(next, key)
      records.put(id, aliasPrefix + encodeURIComponent(sample.id))
      if (selectedKey) records.put(id, selectedKey)
    }
  })
  return saved
}

export function migrateUserSamples(database: ExperimentDatabase) {
  const current = migrations.get(database)
  if (current) return current
  const pending = serialize(database, async () => {
    const categories = await database.entries<SavedSample>('category-sample:')
    const samples = await database.entries<SavedSample>('sample:')
    const mapping: Record<string, string> = {}
    for (const [key, value] of await database.entries<string>(aliasPrefix)) {
      mapping[decodeURIComponent(key.slice(aliasPrefix.length))] = value
    }
    const pendingSamples: SavedSample[] = []
    for (const [, sample] of [...categories, ...samples]) {
      if (!sample || typeof sample.id !== 'string' || !Array.isArray(sample.resources)) continue
      if (!mapping[sample.id]) pendingSamples.push(sample)
    }
    if (pendingSamples.length) {
      const histories = await database.list<{ sampleId: string; createdAt: number }>('history:')
      let migrationTime = await database.read<number>('user-sample-migration-time:v2')
      if (migrationTime === undefined) {
        migrationTime = Date.now()
        await database.write([['user-sample-migration-time:v2', migrationTime]])
      }
      const times = new Map<string, number>()
      for (const history of histories) {
        if (Number.isFinite(history.createdAt)) times.set(history.sampleId, Math.max(times.get(history.sampleId) ?? 0, history.createdAt))
      }
      for (const sample of pendingSamples) {
        if (mapping[sample.id]) continue
        const saved = await saveUserSample(database, sample, [], times.get(sample.id) ?? migrationTime)
        mapping[sample.id] = saved.id
      }
    }
    const selections = await database.entries<string>('category-selected:')
    const rewrites = selections.filter(([, oldId]) => mapping[oldId] && mapping[oldId] !== oldId)
    if (rewrites.length) {
      await database.atomic(records => {
        for (const [key, oldId] of rewrites) {
          const request = records.get(key)
          request.onsuccess = () => { if (request.result === oldId) records.put(mapping[oldId], key) }
        }
      })
    }
    return mapping
  })
  migrations.set(database, pending)
  void pending.finally(() => { if (migrations.get(database) === pending) migrations.delete(database) }).catch(() => {})
  return pending
}

async function readSaved(database: ExperimentDatabase, id: string) {
  const canonical = await canonicalSampleId(database, id)
  return await database.read<UserSample>(userPrefix + canonical) ?? await database.read<UserSample>(demoPrefix + canonical)
}

export function createUserSamples(database: ExperimentDatabase) {
  return {
    async list() {
      await migrateUserSamples(database)
      const samples = await database.list<UserSample>(userPrefix)
      return samples.sort((a, b) => b.lastUsedAt - a.lastUsedAt || a.id.localeCompare(b.id))
    },
    async get(id: string) {
      await migrateUserSamples(database)
      const sample = await readSaved(database, id)
      if (!sample) throw new Error('已保存素材不可用')
      const resources = await Promise.all(sample.resources.map(async ({ artifactId, ...resource }) => {
        const artifact = await database.read<StoredArtifact>(artifactKey(artifactId))
        if (artifact?.kind !== 'blob' || !(artifact.blob instanceof Blob)) throw new Error('已保存素材不可用')
        return { resource, artifactId, blob: artifact.blob, schema: artifact.schema }
      }))
      return { sample, resources }
    },
    async touch(id: string, selectedKey?: string) {
      await migrateUserSamples(database)
      const sample = await readSaved(database, id)
      if (!sample) throw new Error('已保存素材不可用')
      // Callers check the algorithm contract before a successful selection is remembered.
      await database.atomic(records => {
        const request = records.get(sampleStorageKey(sample))
        request.onsuccess = () => {
          if (!request.result) return
          records.put({ ...request.result, lastUsedAt: Date.now() }, sampleStorageKey(sample))
          if (selectedKey) records.put(sample.id, selectedKey)
        }
      })
    },
    async thumbnail(id: string) {
      const sample = await readSaved(database, id)
      if (!sample) throw new Error('已保存素材不可用')
      if (sample.thumbnailArtifactId) {
        const existing = await database.read<StoredArtifact>(artifactKey(sample.thumbnailArtifactId))
        if (existing?.kind === 'blob') return existing.blob
      }
      const { resources } = await this.get(id)
      const blob = resources[0]?.blob
      if (!blob) throw new Error('已保存素材不可用')
      if (typeof createImageBitmap !== 'function') return blob
      const bitmap = await createImageBitmap(blob)
      let thumbnail: Blob
      try {
        const canvas = document.createElement('canvas')
        const scale = Math.min(1, 240 / bitmap.width, 160 / bitmap.height)
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('无法生成预览')
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        thumbnail = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('无法生成预览')), 'image/jpeg', 0.8))
      } finally { bitmap.close() }
      const thumbnailArtifactId = 'thumbnail:' + sample.id
      await database.atomic(records => {
        const request = records.get(sampleStorageKey(sample))
        request.onsuccess = () => {
          if (!request.result) return
          records.put({ kind: 'blob', blob: thumbnail, schema: { type: 'encoded-image' } }, artifactKey(thumbnailArtifactId))
          records.put({ ...request.result, thumbnailArtifactId }, sampleStorageKey(sample))
        }
      })
      return thumbnail
    },
  }
}
