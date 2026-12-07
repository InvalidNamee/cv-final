import type { SavedSample } from '../../src/samples/storage/categorySamples'
import type { StoredArtifact } from '../../src/core/data/artifacts'

export function legacyMedia(id: string, name: string, metadata: Record<string, unknown> = { source: 'local-file' }, artifactId = 'image-' + id) {
  const schema = { type: 'image', dtype: 'uint8', shape: ['H', 'W', 4], layout: 'RGBA' } as const
  const sample: SavedSample = {
    id, name, metadata: {}, tags: [], relations: [],
    resources: [{ id: 'image', role: 'image', type: 'image', schema, artifactId, metadata: { ...metadata, label: name, width: 16, height: 16 } }],
  }
  const artifact: StoredArtifact = { kind: 'blob', blob: new Blob([artifactId], { type: 'image/png' }), schema }
  return { sample, entry: ['artifact:' + artifactId, artifact] as const }
}
