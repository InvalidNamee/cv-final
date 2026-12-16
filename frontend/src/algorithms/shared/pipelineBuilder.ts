import type { Algorithm, DataNode, Stage } from '../../core/schema/pipeline'
import { artifactView as view, classicImageContract, imageNode, input as wireIn, output as wireOut } from './classicImage'
import { gray as graySchema, rgba } from '../../operations/opencv/schemas'

export interface StepDefinition {
  id: string
  operationId: string
  label: string
  inputs?: Readonly<Record<string, string>>
  outputs: Readonly<Record<string, DataNode>>
  editableParameters?: readonly string[]
  parameterOverrides?: Readonly<Record<string, unknown>>
}

export function baseNodes() {
  const original = imageNode('original', '原图', rgba)
  const gray = imageNode('gray', '灰度图', graySchema)
  gray.renderers = [...gray.renderers,
    view('point-trace', { gray: 'gray', original: 'original' }, { kind: 'gray' }, 'teaching-preview')]
  return { original, gray }
}

export function buildAlgorithm(config: {
  id: string
  version?: string
  name: string
  description: string
  sampleId: string
  output: string
  data: readonly DataNode[]
  steps: readonly StepDefinition[]
  stages?: readonly Stage[]
  tags?: readonly string[]
  parameters?: Algorithm['parameters']
  parameterBindings?: Algorithm['parameterBindings']
  presentation?: { comparisonLabel?: string; runLabel?: string }
}): Algorithm {
  const nodes = new Map<string, DataNode>()
  for (const node of [...config.data, ...config.steps.flatMap(step => Object.values(step.outputs))]) nodes.set(node.id, node)
  const dataNodes = [...nodes.values()]
  const edges = config.steps.flatMap(step => [
    ...Object.entries(step.inputs ?? {}).map(([port, data]) => wireIn(data, step.id, port)),
    ...Object.entries(step.outputs).map(([port, node]) => wireOut(step.id, node.id, port)),
  ])
  const stepById = new Map(config.steps.map(step => [step.id, {
    id: step.id,
    label: step.label,
    operationNodeId: step.id,
    dataNodeIds: Object.values(step.outputs).map(node => node.id),
  }]))
  const defaultStage: Stage = {
    id: 'flow', name: '处理流程', inputNodeIds: ['original'], outputNodeIds: [config.output],
    steps: [...stepById.values()],
    dataNodeIds: [...new Set(['original', ...config.steps.flatMap(step => Object.values(step.outputs).map(node => node.id))])],
    operationNodeIds: config.steps.map(step => step.id),
    children: [],
  }
  const stages = config.stages
    ? config.stages.map(stage => ({
        ...stage,
        steps: stage.steps.length
          ? stage.steps
          : stage.operationNodeIds.flatMap(id => {
              const entry = stepById.get(id)
              return entry ? [entry] : []
            }),
      }))
    : [defaultStage]
  return {
    id: config.id, name: config.name, version: config.version ?? '1.0.0', description: config.description,
    parameters: config.parameters, parameterBindings: config.parameterBindings,
    tags: config.tags ?? ['basic'],
    sampleContract: classicImageContract, sampleBindings: { image: 'original' }, defaultSampleIds: [config.sampleId],
    presentation: config.presentation, pipeline: {
      id: config.id + '-pipeline', inputNodeIds: ['original'], outputNodeIds: [config.output],
      dataNodes, operationNodes: config.steps.map(step => ({
        id: step.id, operationId: step.operationId, parameterOverrides: step.parameterOverrides, editableParameters: step.editableParameters,
      })), edges, stages,
    },
  }
}
