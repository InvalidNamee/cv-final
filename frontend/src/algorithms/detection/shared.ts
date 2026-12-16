import type { Algorithm, DataNode, OperationNode, OperationVisualRole, Stage, StageStep } from '../../core/schema/pipeline'
import { PYTHON_BACKEND } from '../../executors/backend/spec'
import { detectionArtifactSchema, detectionOutputSchema } from '../../operations/backend/detection'
import { rgba } from '../../operations/opencv/schemas'
import { artifactNode, artifactView as view, classicImageContract, input, output } from '../shared/classicImage'

export function detectionArtifactNode(id: string, label: string, pngField?: string): DataNode {
  const renderers = [view('detection-artifact', { data: id })]
  if (pngField) renderers.push(view('backend-image', { image: id }, { pngField }))
  return artifactNode(id, label, detectionArtifactSchema, renderers)
}

export function detectionOutputNode(id: string, label: string): DataNode {
  return artifactNode(id, label, detectionOutputSchema, [
    view('detection-predictions', { data: id }),
    view('backend-image', { image: id }, { pngField: 'imageBase64' }),
  ])
}

export function detectionOp(id: string, operationId: string, label: string, visualRole: OperationVisualRole = 'op'): OperationNode {
  return { id, operationId, label, visualRole }
}

export function detectionStage(
  id: string,
  name: string,
  description: string,
  color: string,
  inputNodeIds: readonly string[],
  outputNodeIds: readonly string[],
  dataNodeIds: readonly string[],
  operationNodeIds: readonly string[],
  steps: readonly StageStep[],
  defaultCollapsed = false,
): Stage {
  return {
    id, name, description, color, inputNodeIds, outputNodeIds, dataNodeIds, operationNodeIds,
    steps, children: [], collapsible: true, defaultCollapsed,
    previewNodeIds: outputNodeIds,
  }
}

export interface DetectionAlgorithmConfig {
  id: string
  name: string
  description: string
  group: 'traditional' | 'deep'
  parameters: Algorithm['parameters']
  entryOperationId: string
  dataNodes: DataNode[]
  operationNodes: OperationNode[]
  edges: Algorithm['pipeline']['edges']
  outputNodeId: string
  outputPortId: string
  stages: Stage[]
}

export function buildDetectionAlgorithm(config: DetectionAlgorithmConfig): Algorithm {
  return {
    id: config.id,
    name: config.name,
    description: config.description,
    version: config.group === 'deep' ? '1.2.0' : '1.1.0',
    executorId: PYTHON_BACKEND.id,
    tags: ['detection', config.group],
    sampleContract: classicImageContract,
    sampleBindings: { image: 'original' },
    defaultSampleIds: [],
    parameters: config.parameters,
    parameterBindings: Object.fromEntries((config.parameters ?? []).map(parameter => [
      parameter.id,
      [{ operationNodeId: config.entryOperationId, parameterId: parameter.id }],
    ])),
    pipeline: {
      id: config.id + '-pipeline',
      inputNodeIds: ['original'],
      outputNodeIds: [config.outputNodeId],
      dataNodes: [
        artifactNode('original', '输入图像', rgba, [view('image', { image: 'original' })]),
        ...config.dataNodes,
      ],
      operationNodes: config.operationNodes,
      edges: [input('original', config.entryOperationId, 'input'), ...config.edges],
      stages: config.stages,
    },
  }
}

export function step(id: string, label: string, operationNodeId: string, dataNodeIds: readonly string[]): StageStep {
  return { id, label, operationNodeId, dataNodeIds }
}

export { detectionArtifactSchema, detectionOutputSchema, input, output }
export type { OperationNode, Stage, StageStep }
