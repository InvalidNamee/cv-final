import type { DataRef, DataSchema } from './data'

export interface SampleResource {
  id: string
  type: string
  role?: string
  schema?: DataSchema
  dataRef: DataRef
  metadata: Readonly<Record<string, unknown>>
}

export interface ResourceRelation {
  type: string
  resourceIds: readonly string[]
  metadata?: Readonly<Record<string, unknown>>
}

export interface Sample {
  id: string
  name: string
  description?: string
  resources: readonly SampleResource[]
  relations: readonly ResourceRelation[]
  tags: readonly string[]
  metadata: Readonly<Record<string, unknown>>
}

export interface InputSpec {
  name: string
  schema: DataSchema
  required: boolean
  minCount?: number
  maxCount?: number
}

export interface ConstraintSpec {
  type: string
  arguments?: Readonly<Record<string, unknown>>
}

export interface SampleContract {
  inputs: readonly InputSpec[]
  constraints: readonly ConstraintSpec[]
}

export interface Category {
  id: string
  name: string
  description?: string
  sampleContract: SampleContract
  semanticTags: readonly string[]
  algorithmIds: readonly string[]
}
