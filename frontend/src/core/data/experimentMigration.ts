import type { SavedRun } from '../execution/runJournal'
import type { SavedOutputs } from '../execution/resultCache'
import { currentKey, generationKey, scopedCacheKey } from './experimentCache'
import type { ExperimentDatabase } from './experimentDatabase'
import { migrateUserSamples } from '../../samples/storage/userSamples'
import type { SavedSample } from '../../samples/storage/categorySamples'
import type { StoredArtifact } from './artifacts'

// Migration participates in the generation transaction: legacy data is never promoted after a clear.
export async function migrateExperimentData(database: ExperimentDatabase) {
  const aliases = await migrateUserSamples(database)
  const histories = await database.entries<SavedRun>('history:')
  const legacyCaches = await database.entries<SavedOutputs>('cache:')
  for (const [legacyKey, saved] of histories) {
    if (!saved?.algorithmId || !saved.sampleId || !Array.isArray(saved.steps)) continue
    const next = { ...saved, sampleId: aliases[saved.sampleId] ?? saved.sampleId, generation: 0 }
    const target = currentKey(next.algorithmId, next.categoryId, next.sampleId, next.algorithmVersion, next.executorId)
    const outputs = new Set(saved.steps.flatMap(step => Object.values(step.artifacts)))
    await database.atomic(store => {
      const generation = store.get(generationKey(saved.algorithmId))
      generation.onsuccess = () => {
        if ((generation.result ?? 0) !== 0) { store.delete(legacyKey); return }
        const current = store.get(target)
        current.onsuccess = () => {
          const existing = current.result as SavedRun | undefined
          if (!existing || existing.createdAt < next.createdAt || existing.createdAt === next.createdAt && existing.id < next.id) {
            // Keep a single latest node state, never a replay event list.
            const steps = next.steps.filter((step, index, all) => !all.slice(index + 1).some(later => later.operationId === step.operationId))
            store.put({ ...next, steps }, target)
          }
          for (const [key, ids] of legacyCaches) {
            if (key.startsWith('cache:v2:') || !ids || !Object.values(ids).length) continue
            if (Object.values(ids).every(id => outputs.has(id))) store.put(ids, scopedCacheKey(next.algorithmId, 0, key))
          }
          store.delete(legacyKey)
        }
      }
    })
  }
  // Remove only legacy cache indexes now owned by a migrated namespace; preserve unidentifiable legacy data.
  const obsoleteCaches = legacyCaches.filter(([key]) => !key.startsWith('cache:v2:'))
  if (obsoleteCaches.length) {
    const migrated = await database.entries<SavedOutputs>('cache:v2:')
    const signatures = new Set(migrated.map(([, value]) => JSON.stringify(value)))
    const removable = obsoleteCaches.filter(([, value]) => signatures.has(JSON.stringify(value))).map(([key]) => key)
    if (removable.length) await database.mutate([], removable)
  }
  const legacySamples = [...await database.entries<SavedSample>('category-sample:'), ...await database.entries<SavedSample>('sample:')]
  const obsolete: string[] = []
  for (const [key, sample] of legacySamples) {
    if (!aliases[sample?.id] || !Array.isArray(sample.resources)) continue
    const artifacts = await Promise.all(sample.resources.map(resource => database.read<StoredArtifact>('artifact:' + resource.artifactId)))
    if (artifacts.every(artifact => artifact?.kind === 'blob' && artifact.blob instanceof Blob)) obsolete.push(key)
  }
  const completed = await database.read('experiment-migration:v2')
  if (obsolete.length || !completed) {
    await database.mutate([['experiment-migration:v2', { version: 2, completedAt: Date.now() }]], obsolete)
  }
}
