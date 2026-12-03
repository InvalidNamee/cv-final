import type { DataRef, DataSchema } from '../schema/data'
import type { ExecutionSpec } from '../schema/execution'
import type { DataNode } from '../schema/pipeline'
import type { Sample } from '../schema/sample'

export interface RuntimeValue {
  schema: DataSchema
  value: unknown
  metadata?: Readonly<Record<string, unknown>>
  dispose?: () => void
}

export interface OperationCall {
  inputs: Readonly<Record<string, DataRef>>
  outputs: ReadonlyMap<string, DataNode>
  parameters: Readonly<Record<string, unknown>>
  read(ref: DataRef): RuntimeValue
  signal: AbortSignal
}

export interface OperationImplementation {
  spec: ExecutionSpec
  cacheable?: boolean
  invoke(call: OperationCall): Promise<Readonly<Record<string, RuntimeValue>>> | Readonly<Record<string, RuntimeValue>>
}

export interface ExecutorRegistration {
  id: string
  label: string
  implementations: readonly OperationImplementation[]
}

export interface RunInput {
  sample: Sample
  owner: string
}
