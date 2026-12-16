import type { RuntimeValue } from '../execution/contracts'
import type { DataRef } from '../schema/data'
import type { ExperimentDatabase } from './experimentDatabase'
import type { DataStore } from './store'

type ValueInfo = Pick<RuntimeValue, 'schema' | 'metadata'>
export type StoredArtifact = ValueInfo & (
  | { kind: 'json'; value: unknown }
  | { kind: 'blob'; blob: Blob }
  | { kind: 'opencv-mat'; rows: number; cols: number; type: number; bytes: Uint8Array<ArrayBuffer> }
)

export function artifactKey(id: string) {
  return 'artifact:' + id
}

export function encodeBlob(data: RuntimeValue): StoredArtifact | undefined {
  return data.value instanceof Blob ? { kind: 'blob', blob: data.value, schema: data.schema, metadata: data.metadata } : undefined
}

export async function restoreArtifact(
  database: ExperimentDatabase,
  store: DataStore,
  owner: string,
  id: string,
  decode: (artifact: StoredArtifact) => RuntimeValue | Promise<RuntimeValue>,
): Promise<DataRef> {
  const artifact = await database.read<StoredArtifact>(artifactKey(id))
  if (!artifact) throw new Error('已保存的产物不可用')
  const data = await decode(artifact)
  try {
    return store.put(owner, data)
  } catch (cause) {
    data.dispose?.()
    throw cause
  }
}
