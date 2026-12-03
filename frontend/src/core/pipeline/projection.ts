import type { ResolvedPipeline } from './resolve'

export function projectPipeline(plan: ResolvedPipeline) {
  const producers = Object.fromEntries(plan.sequence.flatMap(operation => [...operation.outputs.values()]
    .map(node => [node.id, operation.node.id])))
  const stages = new Map<string, string>()
  function readStage(stage: ResolvedPipeline['algorithm']['pipeline']['stages'][number]) {
    for (const id of stage.operationNodeIds) stages.set(id, stage.name)
    for (const child of stage.children) readStage(child)
  }
  plan.algorithm.pipeline.stages.forEach(readStage)
  const colors = ['#9b462d', '#684897', '#297373', '#3c638f', '#805a12', '#426a38', '#954e75']
  return {
    producers,
    graph: plan.sequence.map(({ node, definition, inputs, outputs }, index) => ({
      id: node.id, label: node.label ?? definition.label, stage: stages.get(node.id), color: colors[index % colors.length],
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
