export interface DataSchema {
  type: string
  shape?: readonly (number | string)[]
  dtype?: string
  layout?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface DataRef {
  id: string
  storage: 'memory' | 'asset' | 'object-url' | 'remote'
  locator: string
}

export interface DataInstance {
  id: string
  nodeId: string
  runId: string
  schema: DataSchema
  dataRef: DataRef
  metadata: Readonly<Record<string, unknown>>
}
