import type { StageStep } from '../schema/pipeline'
import type { ResolvedOperation, ResolvedPipeline } from './resolve'

export interface ProjectedStageSchematicNode {
  id: string
  kind: 'op' | 'data'
  label: string
}

export interface ProjectedStageSchematicEdge {
  from: string
  to: string
}

export interface ProjectedStage {
  id: string
  name: string
  description?: string
  color: string
  collapsible: boolean
  defaultCollapsed: boolean
  operationNodeIds: readonly string[]
  inputNodeIds: readonly string[]
  outputNodeIds: readonly string[]
  internalDataNodeIds: readonly string[]
  previewNodeIds: readonly string[]
  steps: readonly StageStep[]
  schematic: {
    nodes: readonly ProjectedStageSchematicNode[]
    edges: readonly ProjectedStageSchematicEdge[]
  }
}

const STAGE_ACCENT_PALETTE = ['#2563eb', '#0f766e', '#7c3aed', '#b45309', '#be123c'] as const

// 实时流只提供结构与讲解，不需要为展示注册静态执行器。
export type DisplayOperation = Pick<ResolvedOperation, 'node' | 'inputs' | 'outputs'> & {
  definition: Pick<ResolvedOperation['definition'], 'label' | 'presentation'>
}

interface DisplayPlan {
  data: ResolvedPipeline['data']
  steps: ResolvedPipeline['steps']
  algorithm: { pipeline: Pick<ResolvedPipeline['algorithm']['pipeline'], 'inputNodeIds' | 'outputNodeIds' | 'stages'> }
  sequence: readonly DisplayOperation[]
  operations: ReadonlyMap<string, DisplayOperation>
}

export function projectPipeline(plan: DisplayPlan) {
  const producers = Object.fromEntries(plan.sequence.flatMap(operation => [...operation.outputs.values()]
    .map(node => [node.id, operation.node.id])))

  const stageNames = new Map<string, string>()
  const pipelineBoundaryIds = new Set([
    ...plan.algorithm.pipeline.inputNodeIds,
    ...plan.algorithm.pipeline.outputNodeIds,
  ])

  const opMap = new Map(plan.sequence.map(item => [item.node.id, item]))
  const opOrder = new Map(plan.sequence.map((item, idx) => [item.node.id, idx]))

  const projectedStages: ProjectedStage[] = []
  let collapsibleIndex = 0

  function readStage(stage: ResolvedPipeline['algorithm']['pipeline']['stages'][number]) {
    for (const id of stage.operationNodeIds) stageNames.set(id, stage.name)

    const collapsible = Boolean(stage.collapsible)
    const color = stage.color
      ?? (collapsible
        ? STAGE_ACCENT_PALETTE[collapsibleIndex++ % STAGE_ACCENT_PALETTE.length]
        : STAGE_ACCENT_PALETTE[0])

    const orderedOps = [...stage.operationNodeIds]
      .filter(id => opMap.has(id))
      .sort((a, b) => (opOrder.get(a) ?? 0) - (opOrder.get(b) ?? 0))
    const stageOpSet = new Set(orderedOps)

    const producedByStage: string[] = []
    const producedSet = new Set<string>()
    for (const opId of orderedOps) {
      const op = opMap.get(opId)!
      for (const dataNode of op.outputs.values()) {
        if (!producedSet.has(dataNode.id)) {
          producedSet.add(dataNode.id)
          producedByStage.push(dataNode.id)
        }
      }
    }

    const stageInputHintSet = new Set(stage.inputNodeIds)
    const internalDataSet = new Set<string>()
    const internalDataNodeIds: string[] = []
    for (const id of [...producedByStage, ...stage.dataNodeIds]) {
      if (pipelineBoundaryIds.has(id) || internalDataSet.has(id)) continue
      const isProducedHere = producedSet.has(id)
      const isFreeDeclared = !producers[id] && !stageInputHintSet.has(id)
      if (isProducedHere || isFreeDeclared) {
        internalDataSet.add(id)
        internalDataNodeIds.push(id)
      }
    }

    const externalInputsSet = new Set<string>()
    const inputNodeIds: string[] = []
    for (const opId of orderedOps) {
      const op = opMap.get(opId)!
      for (const dataNode of op.inputs.values()) {
        if (!producedSet.has(dataNode.id) && !externalInputsSet.has(dataNode.id)) {
          externalInputsSet.add(dataNode.id)
          inputNodeIds.push(dataNode.id)
        }
      }
    }
    for (const id of stage.inputNodeIds) {
      if (!internalDataSet.has(id) && !externalInputsSet.has(id)) {
        externalInputsSet.add(id)
        inputNodeIds.push(id)
      }
    }

    const consumedOutside = new Set<string>()
    for (const op of plan.sequence) {
      if (stageOpSet.has(op.node.id)) continue
      for (const dataNode of op.inputs.values()) consumedOutside.add(dataNode.id)
    }

    const outputNodeSet = new Set<string>()
    const outputNodeIds: string[] = []
    for (const id of producedByStage) {
      if (consumedOutside.has(id) || plan.algorithm.pipeline.outputNodeIds.includes(id) || stage.outputNodeIds.includes(id)) {
        if (!outputNodeSet.has(id)) {
          outputNodeSet.add(id)
          outputNodeIds.push(id)
        }
      }
    }
    for (const id of stage.outputNodeIds) {
      if (producedSet.has(id) && !outputNodeSet.has(id)) {
        outputNodeSet.add(id)
        outputNodeIds.push(id)
      }
    }

    const fallbackOutputs = outputNodeIds.filter(id => !pipelineBoundaryIds.has(id))
    const lastInternal = internalDataNodeIds.length ? [internalDataNodeIds[internalDataNodeIds.length - 1]] : []
    const previewNodeIds = (stage.previewNodeIds?.length
      ? stage.previewNodeIds
      : (fallbackOutputs.length ? fallbackOutputs : lastInternal)
    ).slice(0, 4)

    const schematicNodes: ProjectedStageSchematicNode[] = [
      ...orderedOps.map(id => {
        const op = opMap.get(id)!
        return { id, kind: 'op' as const, label: op.node.label ?? op.definition.label }
      }),
      ...internalDataNodeIds.map(id => {
        const data = plan.data.get(id)
        return { id, kind: 'data' as const, label: data?.label ?? id }
      }),
    ]
    const schematicEdges: ProjectedStageSchematicEdge[] = []
    for (const opId of orderedOps) {
      const op = opMap.get(opId)!
      for (const input of op.inputs.values()) {
        if (internalDataSet.has(input.id)) schematicEdges.push({ from: input.id, to: opId })
      }
      for (const output of op.outputs.values()) {
        if (internalDataSet.has(output.id)) schematicEdges.push({ from: opId, to: output.id })
      }
    }

    projectedStages.push({
      id: stage.id,
      name: stage.name,
      description: stage.description,
      color,
      collapsible,
      defaultCollapsed: collapsible && Boolean(stage.defaultCollapsed),
      operationNodeIds: orderedOps,
      inputNodeIds,
      outputNodeIds,
      internalDataNodeIds,
      previewNodeIds,
      steps: stage.steps,
      schematic: {
        nodes: schematicNodes,
        edges: schematicEdges,
      },
    })

    for (const child of stage.children) readStage(child)
  }

  plan.algorithm.pipeline.stages.forEach(readStage)

  const colors = ['#9b462d', '#684897', '#297373', '#3c638f', '#805a12', '#426a38', '#954e75']
  return {
    producers,
    stages: projectedStages,
    graph: plan.sequence.map(({ node, definition, inputs, outputs }, index) => ({
      id: node.id, operationId: node.operationId, visualRole: node.visualRole,
      label: node.label ?? definition.label, stage: stageNames.get(node.id), color: colors[index % colors.length],
      inputs: [...inputs].map(([port, data]) => ({ port, data })),
      outputs: [...outputs].map(([port, data]) => ({ port, data })),
    })),
    inputs: plan.algorithm.pipeline.inputNodeIds.map(id => plan.data.get(id)!),
    outputs: plan.algorithm.pipeline.outputNodeIds.map(id => plan.data.get(id)!),
    steps: plan.steps.map(step => {
      const operation = step.operationNodeId ? plan.operations.get(step.operationNodeId) : undefined
      const presentation = {
        ...operation?.definition.presentation,
        ...operation?.node.presentationOverrides,
        ...step.presentation,
      }
      return {
        id: step.id, label: step.label, operationId: step.operationNodeId,
        nodes: (step.dataNodeIds ?? []).map(id => plan.data.get(id)!),
        presentation,
        explainers: step.explainer ? [step.explainer] : (presentation.explainers ?? []),
      }
    }),
  }
}

export type PipelineProjection = ReturnType<typeof projectPipeline>
