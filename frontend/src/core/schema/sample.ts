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

// Contract validation uses persisted metadata; loading blobs is a separate operation.
export type SampleMetadata = Omit<Sample, 'resources'> & {
  resources: readonly Omit<SampleResource, 'dataRef'>[]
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

export interface CategoryGroup {
  id: string
  name: string
  algorithmIds: readonly string[]
}

export interface Category {
  id: string
  name: string
  description?: string
  sampleContract: SampleContract
  semanticTags: readonly string[]
  demoSampleIds?: readonly string[]
  groups: readonly CategoryGroup[]
  // 所有分组的并集，保留给兼容性检查和旧调用方。
  algorithmIds: readonly string[]
}

export function defineCategory(input: Omit<Category, 'algorithmIds'>): Category {
  return { ...input, algorithmIds: [...new Set(input.groups.flatMap(group => group.algorithmIds))] }
}
