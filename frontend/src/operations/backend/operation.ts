import type { DataSchema } from '../../core/schema/data'
import type { OperationDefinition, Port } from '../../core/schema/pipeline'
import type { OperationCall, OperationImplementation } from '../../core/execution/contracts'
import { backendSpec } from '../../executors/backend/spec'

export const encodedImage: DataSchema = { type: 'image' }
export const png = (base64: string) => ({ kind: 'png-base64', base64 }) as const

export function imageInput(call: OperationCall, port: string): Blob {
  const value = call.read(call.inputs[port]).value
  if (value instanceof Blob) return value
  throw new Error('请选择图像或视频静态帧')
}

export function backendOperation(
  definition: Omit<OperationDefinition, 'version' | 'implementations'>,
  invoke: OperationImplementation['invoke'],
  cacheable = false,
) {
  const spec = backendSpec(definition.id)
  return {
    definition: { ...definition, version: spec.version, implementations: [spec] },
    implementation: { spec, invoke, cacheable },
  }
}

export const port = (id: string, name: string, schema: DataSchema, required = true): Port => ({ id, name, schema, required })
