import type { PipelineProjection } from '../core/pipeline/projection'
import type { DataNode } from '../core/schema/pipeline'

export interface CanvasNode {
  key: string
  id: string
  kind: 'data' | 'operation'
  label: string
  color?: string
  data?: DataNode
  inputs: readonly string[]
  outputs: readonly string[]
  layer: number
  x: number
  y: number
  width: number
  height: number
}

export interface CanvasEdge {
  id: string
  from: string
  to: string
  port: string
  color: string
  start: Point
  end: Point
  path: string
}
export interface Point { x: number; y: number }
export interface Viewport extends Point { scale: number }
export interface CanvasSize { width: number; height: number }

const nodeWidth = 184
const columnStep = 274
const gap = 34
const padding = 32
const portStart = 64
const portStep = 18

export function layoutPipeline(projection: PipelineProjection) {
  const nodes = new Map<string, CanvasNode>()
  const links: { from: string; to: string; port: string; color: string; portIndex: number; input: boolean }[] = []
  function data(node: DataNode, layer = 0) {
    const key = 'data:' + node.id
    let entry = nodes.get(key)
    if (!entry) {
      entry = { key, id: node.id, kind: 'data', label: node.label, data: node, inputs: [], outputs: [],
        layer, x: 0, y: 0, width: nodeWidth, height: 158 }
      nodes.set(key, entry)
    }
    return entry
  }
  projection.inputs.forEach(node => data(node))
  for (const operation of projection.graph) {
    const inputs = operation.inputs.map(input => data(input.data))
    const layer = inputs.length ? Math.max(...inputs.map(input => input.layer)) + 1 : 0
    const key = 'operation:' + operation.id
    nodes.set(key, {
      key, id: operation.id, kind: 'operation', label: operation.label, color: operation.color,
      inputs: operation.inputs.map(input => input.port), outputs: operation.outputs.map(output => output.port),
      layer, x: 0, y: 0, width: nodeWidth,
      height: Math.max(142, portStart + Math.max(operation.inputs.length, operation.outputs.length) * portStep + 24),
    })
    operation.inputs.forEach((input, portIndex) => links.push({
      from: 'data:' + input.data.id, to: key, port: input.port,
      color: operation.color, portIndex, input: true,
    }))
    operation.outputs.forEach((output, portIndex) => {
      const target = data(output.data, layer + 1)
      target.layer = layer + 1
      links.push({ from: key, to: target.key, port: output.port, color: operation.color, portIndex, input: false })
    })
  }
  // Position complete layers rather than chaining adjacent operations. Shared inputs remain one node.
  const columns = new Map<number, CanvasNode[]>()
  for (const node of nodes.values()) {
    const column = columns.get(node.layer) ?? []
    column.push(node)
    columns.set(node.layer, column)
  }
  const columnHeight = (column: readonly CanvasNode[]) => column.reduce((sum, node) => sum + node.height, 0) + Math.max(0, column.length - 1) * gap
  const height = Math.max(220, ...[...columns.values()].map(columnHeight)) + padding * 2
  for (const [layer, column] of columns) {
    let y = (height - columnHeight(column)) / 2
    for (const node of column) {
      node.x = padding + layer * columnStep
      node.y = y
      y += node.height + gap
    }
  }
  const edges: CanvasEdge[] = links.map((link, index) => {
    const source = nodes.get(link.from)!
    const target = nodes.get(link.to)!
    const start = { x: source.x + source.width,
      y: source.y + (link.input ? source.height / 2 : portStart + link.portIndex * portStep) }
    const end = { x: target.x,
      y: target.y + (link.input ? portStart + link.portIndex * portStep : target.height / 2) }
    const bend = Math.max(32, (end.x - start.x) / 2)
    return { id: 'edge:' + index, from: link.from, to: link.to, port: link.port, color: link.color, start, end,
      path: `M ${start.x} ${start.y} C ${start.x + bend} ${start.y}, ${end.x - bend} ${end.y}, ${end.x} ${end.y}` }
  })
  const width = Math.max(260, ...[...nodes.values()].map(node => node.x + node.width)) + padding
  return { nodes: [...nodes.values()], edges, width, height,
    signature: JSON.stringify([projection.graph.map(operation => operation.id), edges.map(edge => [edge.from, edge.to, edge.port])]) }
}

export function fitPipeline(canvas: CanvasSize, size: CanvasSize): Viewport {
  const scale = Math.max(0.01, Math.min(1, (size.width - 32) / canvas.width, (size.height - 32) / canvas.height))
  return { scale, x: (size.width - canvas.width * scale) / 2, y: (size.height - canvas.height * scale) / 2 }
}

export function zoomPipeline(view: Viewport, scale: number, anchor: Point): Viewport {
  const ratio = scale / view.scale
  return { scale, x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio }
}
