import type { ResolvedPipeline } from './resolve'

export function projectPipeline(plan: ResolvedPipeline) {
  return {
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
