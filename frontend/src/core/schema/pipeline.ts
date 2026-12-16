import type { DataSchema } from './data'
import type { ExecutionSpec } from './execution'
import type { AlgorithmPresentation, ControlConfig, ExplainerConfig, OperationPresentation, RendererConfig } from './presentation'
import type { ConstraintSpec, SampleContract } from './sample'

export interface Port {
  id: string
  name: string
  schema: DataSchema
  required?: boolean
}

export interface ParameterVisibility {
  parameterId: string
  equals: unknown
}

export interface ParameterSpec<T = unknown> {
  id: string
  label: string
  description?: string
  type: string
  default: T
  constraints?: Readonly<Record<string, unknown>>
  control?: ControlConfig
  updatePolicy?: 'immediate' | 'debounce' | 'manual'
  // 仅当引用的另一个参数等于给定值时才显示当前控件。
  visibleWhen?: ParameterVisibility
}

export interface OperationDefinition {
  id: string
  version: string
  label: string
  inputs: readonly Port[]
  outputs: readonly Port[]
  parameters?: readonly ParameterSpec[]
  constraints?: readonly ConstraintSpec[]
  implementations: readonly ExecutionSpec[]
  presentation: OperationPresentation
}

export type NodeVisualRole =
  | 'input' | 'preprocess' | 'conv' | 'pool' | 'shortcut' | 'norm'
  | 'attention' | 'merge' | 'concat' | 'fc' | 'softmax' | 'artifact'

export type OperationVisualRole =
  | 'conv' | 'pool' | 'add' | 'concat' | 'fc' | 'softmax' | 'attention' | 'op'

export interface DataVisualHint {
  /** Nominal tensor shape [C, H, W] used to size 3D tensor blocks before runtime output arrives. */
  shape?: readonly [number, number, number]
  role?: NodeVisualRole
}

export interface OperationNode {
  id: string
  operationId: string
  operationVersion?: string
  label?: string
  visualRole?: OperationVisualRole
  parameterOverrides?: Readonly<Record<string, unknown>>
  presentationOverrides?: OperationPresentation
  editableParameters?: readonly string[]
}

export interface DataNode {
  id: string
  label: string
  description?: string
  schema: DataSchema
  visual?: DataVisualHint
  renderers: readonly RendererConfig[]
  defaultRenderer?: string
}

export interface Edge {
  id: string
  from: { nodeId: string; portId?: string }
  to: { nodeId: string; portId?: string }
}

export interface StageStep {
  id: string
  label: string
  operationNodeId?: string
  dataNodeIds?: readonly string[]
  presentation?: OperationPresentation
  explainer?: ExplainerConfig
}

export interface Stage {
  id: string
  name: string
  description?: string
  steps: readonly StageStep[]
  dataNodeIds: readonly string[]
  operationNodeIds: readonly string[]
  inputNodeIds: readonly string[]
  outputNodeIds: readonly string[]
  children: readonly Stage[]
  defaultCollapsed?: boolean
  collapsible?: boolean
  previewNodeIds?: readonly string[]
  color?: string
}

export interface PipelineDefinition {
  id: string
  dataNodes: readonly DataNode[]
  operationNodes: readonly OperationNode[]
  edges: readonly Edge[]
  stages: readonly Stage[]
  inputNodeIds: readonly string[]
  outputNodeIds: readonly string[]
}

export interface Algorithm {
  id: string
  executorId?: string
  version: string
  name: string
  description: string
  tags: readonly string[]
  references?: readonly { label: string; url: string }[]
  sampleContract: SampleContract
  sampleBindings: Readonly<Record<string, string>>
  defaultSampleIds: readonly string[]
  parameterBindings?: Readonly<Record<string, readonly { operationNodeId: string; parameterId: string }[]>>
  parameters?: readonly ParameterSpec[]
  presentation?: AlgorithmPresentation
  pipeline: PipelineDefinition
}
