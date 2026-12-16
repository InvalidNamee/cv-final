import { encodeBlob, type StoredArtifact } from '../../core/data/artifacts'
import type { ArtifactCodec } from '../../core/execution/runJournal'

export const backendArtifactCodec: ArtifactCodec = {
  async encode(data) {
    return encodeBlob(data) ?? { kind: 'json', value: data.value, schema: data.schema, metadata: data.metadata }
  },
  async decode(artifact: StoredArtifact) {
    const { schema, metadata } = artifact
    if (artifact.kind === 'blob') return { schema, metadata, value: artifact.blob }
    if (artifact.kind === 'json') return { schema, metadata, value: artifact.value }
    throw new Error('无法恢复该后端产物')
  },
}
