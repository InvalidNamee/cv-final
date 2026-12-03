import type { DataInstance, DataRef } from './data'

export interface ExecutionSpec {
  executorId: string
  implementationId: string
  version: string
  options?: Readonly<Record<string, unknown>>
}

export type ExecutionStatus = 'running' | 'partial' | 'succeeded' | 'failed' | 'cancelled'

export type OperationState =
  | { status: 'pending' | 'running' | 'succeeded' | 'cancelled' }
  | { status: 'failed'; message: string }

export interface ExecutionRun {
  id: string
  algorithmId: string
  algorithmVersion: string
  sampleId: string
  sampleName: string
  inputBindings: Readonly<Record<string, DataRef>>
  parameters: Readonly<Record<string, unknown>>
  operationParameters: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  executorId: string
  executorLabel: string
  dataInstances: Record<string, DataInstance>
  operationStates: Record<string, OperationState>
  status: ExecutionStatus
  createdAt: number
  finishedAt?: number
  error?: string
  trace?: readonly TraceEvent[]
}

export interface TraceEvent {
  runId: string
  operationId: string
  step: number
  timestamp: number
  type: string
  dataRefs?: Readonly<Record<string, DataRef>>
  metrics?: Readonly<Record<string, number>>
  metadata?: Readonly<Record<string, unknown>>
}
