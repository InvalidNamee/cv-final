import type { ExperimentDatabase } from './experimentDatabase'
import type { StoredArtifact } from './artifacts'

export const generationKey = (id: string) => 'cache-generation:' + encodeURIComponent(id)
export const cachePrefix = (id: string) => 'cache:v2:' + encodeURIComponent(id) + ':'
export const currentPrefix = (id: string) => 'current:v2:' + encodeURIComponent(id) + ':'
export const scopedCacheKey = (id: string, generation: number, key: string) => cachePrefix(id) + generation + ':' + key
export const currentKey = (id: string, category: string | undefined, sample: string, version: string, environment: string) =>
  currentPrefix(id) + JSON.stringify([category ?? '', sample, version, environment])

export async function cacheGeneration(database: ExperimentDatabase, id: string) {
  return await database.read<number>(generationKey(id)) ?? 0
}

export class ClearedExperiment extends Error {
  constructor() { super('该实验缓存已清理，请重新运行') }
}

// The generation check and all writes share one transaction, including across tabs.
export async function writeExperiment(database: ExperimentDatabase, id: string, generation: number,
  entries: readonly (readonly [string, unknown])[], signal?: AbortSignal) {
  let accepted = false
  await database.atomic(store => {
    const check = store.get(generationKey(id))
    check.onsuccess = () => {
      if ((check.result ?? 0) !== generation) return
      for (const [key, value] of entries) {
        if (key.startsWith(currentPrefix(id))) {
          const current = store.get(key)
          current.onsuccess = () => {
            if ((current.result?.createdAt ?? -Infinity) <= (value as { createdAt: number }).createdAt) store.put(value, key)
          }
        } else store.put(value, key)
      }
      accepted = true
    }
  }, signal)
  if (!accepted) throw new ClearedExperiment()
}

interface CacheEvent { ids: readonly string[]; database: string }
const subscribers = new Set<(event: CacheEvent) => void>()
const anySubscribers = new Set<(ids: readonly string[]) => void>()
let channel: BroadcastChannel | undefined
function notifications() {
  if (!channel && typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('cv-experiment-cache')
    channel.onmessage = ({ data }) => {
      if (Array.isArray(data?.ids)) {
        for (const listener of subscribers) listener(data)
        for (const listener of anySubscribers) listener(data.ids)
      }
    }
  }
}
export function onCacheCleared(database: ExperimentDatabase, listener: (event: CacheEvent) => void) {
  const local = (event: CacheEvent) => { if (event.database === database.name) listener(event) }
  subscribers.add(local)
  notifications()
  return () => { subscribers.delete(local) }
}
export function onAnyCacheCleared(listener: (ids: readonly string[]) => void) {
  anySubscribers.add(listener)
  return () => { anySubscribers.delete(listener) }
}

function references(value: unknown, result: Set<string>, seen = new Set<object>()) {
  if (value && typeof value === 'object') {
    if (seen.has(value)) return
    seen.add(value)
  }
  if (typeof value === 'string') result.add('artifact:' + value)
  else if (Array.isArray(value)) for (const item of value) references(item, result, seen)
  else if (value && typeof value === 'object' && !(value instanceof Blob) && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
    for (const item of Object.values(value)) references(item, result, seen)
  }
}

export async function clearExperimentCaches(database: ExperimentDatabase, ids: readonly string[]) {
  const selected = [...new Set(ids)]
  if (!selected.length) return
  await database.atomic(store => {
    const read = store.openCursor()
    const entries: [string, unknown][] = []
    read.onsuccess = () => {
      const cursor = read.result
      if (cursor) { entries.push([String(cursor.key), cursor.value]); cursor.continue(); return }
      const keep: [string, unknown][] = []
      for (const [key, value] of entries) {
        if (selected.some(id => key.startsWith(cachePrefix(id)) || key.startsWith(currentPrefix(id)))) store.delete(key)
        else keep.push([key, value])
      }
      const live = new Set<string>()
      for (const [key, value] of keep) if (!key.startsWith('artifact:')) references(value, live)
      for (const [key, value] of entries) {
        // Input blobs remain owned by the media library; collect unreferenced computed artifacts.
        if (key.startsWith('artifact:') && !key.startsWith('artifact:blob:') && (value as StoredArtifact)?.kind && !live.has(key)) store.delete(key)
      }
      for (const id of selected) {
        const generation = entries.find(([key]) => key === generationKey(id))?.[1]
        store.put(Number(generation ?? 0) + 1, generationKey(id))
      }
    }
  })
  const event = { ids: selected, database: database.name }
  for (const listener of subscribers) listener(event)
  for (const listener of anySubscribers) listener(selected)
  notifications()
  channel?.postMessage(event)
}

export async function cacheInventory(database: ExperimentDatabase) {
  const entries = await database.entries<unknown>('')
  const artifacts = new Map(entries.filter(([key]) => key.startsWith('artifact:')))
  const rows = new Map<string, { algorithmId: string; entries: number; bytes: number }>()
  const seen = new Map<string, Set<string>>()
  for (const [key, value] of entries) {
    if (!key.startsWith('cache:v2:') && !key.startsWith('current:v2:')) continue
    let id: string
    try { id = decodeURIComponent(key.split(':')[2]) } catch { continue }
    const row = rows.get(id) ?? { algorithmId: id, entries: 0, bytes: 0 }
    row.entries++
    const refs = new Set<string>(); references(value, refs)
    const counted = seen.get(id) ?? new Set<string>()
    for (const ref of refs) {
      const artifact = artifacts.get(ref) as StoredArtifact | undefined
      if (!counted.has(ref) && !ref.startsWith('artifact:blob:')) {
        if (artifact?.kind === 'opencv-mat') row.bytes += artifact.bytes.byteLength
        else if (artifact?.kind === 'blob') row.bytes += artifact.blob.size
      }
      counted.add(ref)
    }
    rows.set(id, row); seen.set(id, counted)
  }
  return [...rows.values()].sort((a, b) => a.algorithmId.localeCompare(b.algorithmId))
}
