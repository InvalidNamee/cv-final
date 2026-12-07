import { artifactKey, type StoredArtifact } from '../data/artifacts'
import type { ExperimentDatabase } from '../data/experimentDatabase'
import { compatible } from '../compatibility/sample-validator'
import type { ResolvedOperation } from '../pipeline/resolve'
import type { DataNode } from '../schema/pipeline'
import type { OperationImplementation, RuntimeValue } from './contracts'

export type SavedOutputs = Readonly<Record<string, string>>
export type ArtifactDecoder = (saved: StoredArtifact) => Promise<RuntimeValue>
type KeyValue = null | boolean | number | string | KeyValue[] | { [key: string]: KeyValue }

function normalize(value: unknown): KeyValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)) return value
  if (Array.isArray(value)) return Array.from(value, normalize)
  if (typeof value === 'object' && value && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, normalize(item)]))
  }
  throw new Error('参数或输入无法生成缓存键')
}

export function resultKey(
  operation: ResolvedOperation,
  implementation: OperationImplementation,
  environment: string,
  inputIds: Readonly<Record<string, string>>,
  parameters: Readonly<Record<string, unknown>>,
) {
  if (!implementation.cacheable) return
  const { id, version } = operation.definition
  const execution = operation.implementation
  const ports = [...operation.outputs].map(([name, node]) => [name, node.schema])
  try {
    return 'cache:' + JSON.stringify(normalize([
      id, version, execution.executorId, execution.implementationId, execution.version,
      execution.options ?? {}, environment, inputIds, parameters,
      Object.fromEntries(ports),
    ]))
  } catch {
    return undefined
  }
}

export async function readCachedOutputs(
  database: ExperimentDatabase,
  key: string,
  expected: ReadonlyMap<string, DataNode>,
  decode: ArtifactDecoder,
  staged?: SavedOutputs,
) {
  const ids = staged ?? await database.read<SavedOutputs>(key)
  if (!ids || typeof ids !== 'object') return
  const outputs: Record<string, RuntimeValue> = Object.create(null)
  try {
    if (Object.keys(ids).length !== expected.size) return
    for (const [port, node] of expected) {
      if (!Object.hasOwn(ids, port) || typeof ids[port] !== 'string') throw new Error('缓存输出缺失')
      const stored = await database.read<StoredArtifact>(artifactKey(ids[port]))
      if (!stored || !compatible(stored.schema, node.schema)) throw new Error('缓存产物不兼容')
      const data = await decode(stored)
      outputs[port] = data
      if (!compatible(data.schema, node.schema)) throw new Error('恢复的缓存产物不兼容')
    }
    return { ids, outputs }
  } catch {
    for (const value of Object.values(outputs)) value.dispose?.()
    return undefined
  }
}
