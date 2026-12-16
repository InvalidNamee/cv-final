import type { Algorithm, Stage } from '../../core/schema/pipeline'

type Group = [id: string, name: string, operations: string[], collapsed?: boolean]

// 只声明语义分组，边界沿用操作的真实输入输出。未分组的操作保持平铺。
export function grouped(algorithm: Algorithm, ...groups: Group[]): Algorithm {
  const graph = algorithm.pipeline
  const labels = new Map(graph.dataNodes.map(data => [data.id, data.label]))
  const stages = groups.map(([id, name, operations, collapsed = false]): Stage => {
    const members = new Set(operations)
    const outputs = graph.edges.filter(e => e.from.portId && members.has(e.from.nodeId))
    const data = outputs.map(e => e.to.nodeId)
    const inputs = graph.edges.filter(e => e.to.portId && members.has(e.to.nodeId) && !data.includes(e.from.nodeId))
    const external = graph.edges.filter(e => e.to.portId && !members.has(e.to.nodeId)).map(e => e.from.nodeId)
    const outputNodeIds = data.filter(key => external.includes(key) || graph.outputNodeIds.includes(key))
    return {
      id, name, collapsible: true, defaultCollapsed: collapsed, children: [],
      inputNodeIds: [...new Set(inputs.map(e => e.from.nodeId))],
      outputNodeIds, dataNodeIds: data, operationNodeIds: operations,
      steps: operations.map(operationNodeId => {
        const dataNodeIds = outputs.filter(e => e.from.nodeId === operationNodeId).map(e => e.to.nodeId)
        const node = graph.operationNodes.find(op => op.id === operationNodeId)
        return { id: operationNodeId, operationNodeId, dataNodeIds,
          label: node?.label ?? labels.get(dataNodeIds[0]) ?? name }
      }),
    }
  })
  return { ...algorithm, pipeline: { ...graph, stages } }
}
