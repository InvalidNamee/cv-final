import type { ProjectedStage } from '../../core/pipeline/projection'

export interface SchematicGlyph {
  id: string
  kind: 'op' | 'data'
  x: number
  y: number
  r: number
}

export interface SchematicWire {
  from: string
  to: string
  path: string
}

export interface StageSchematicModel {
  pattern: 'serial' | 'parallel' | 'dag'
  nodes: readonly SchematicGlyph[]
  edges: readonly SchematicWire[]
  branchCount: number
}

const VIEW_W = 100
const VIEW_H = 68
const PAD_X = 12
const PAD_Y = 11

export function buildStageSchematic(stage: ProjectedStage): StageSchematicModel {
  const { nodes: rawNodes, edges: rawEdges } = stage.schematic
  if (!rawNodes.length) {
    return { pattern: 'serial', nodes: [], edges: [], branchCount: 0 }
  }

  const nodeMap = new Map(rawNodes.map((n, index) => [n.id, { ...n, index }]))
  const preds = new Map<string, string[]>()
  const succs = new Map<string, string[]>()
  const indeg = new Map<string, number>()

  for (const n of rawNodes) {
    preds.set(n.id, [])
    succs.set(n.id, [])
    indeg.set(n.id, 0)
  }
  for (const e of rawEdges) {
    if (!nodeMap.has(e.from) || !nodeMap.has(e.to)) continue
    preds.get(e.to)!.push(e.from)
    succs.get(e.from)!.push(e.to)
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1)
  }

  const queue = rawNodes.filter(n => (indeg.get(n.id) ?? 0) === 0).map(n => n.id)
  const topo: string[] = []
  while (queue.length) {
    const id = queue.shift()!
    topo.push(id)
    for (const nxt of succs.get(id) ?? []) {
      const d = (indeg.get(nxt) ?? 0) - 1
      indeg.set(nxt, d)
      if (d === 0) queue.push(nxt)
    }
  }
  for (const n of rawNodes) {
    if (!topo.includes(n.id)) topo.push(n.id)
  }

  const layerOf = new Map<string, number>()
  for (const id of topo) {
    const p = preds.get(id) ?? []
    layerOf.set(id, p.length ? Math.max(...p.map(pid => (layerOf.get(pid) ?? 0) + 1)) : 0)
  }

  const columns = new Map<number, string[]>()
  for (const id of topo) {
    const l = layerOf.get(id) ?? 0
    const col = columns.get(l) ?? []
    col.push(id)
    columns.set(l, col)
  }

  const orderedLayers = [...columns.keys()].sort((a, b) => a - b)
  const colCount = Math.max(1, orderedLayers.length)
  const usableW = VIEW_W - PAD_X * 2
  const usableH = VIEW_H - PAD_Y * 2

  const positioned = new Map<string, SchematicGlyph>()
  const maxColLen = Math.max(...orderedLayers.map(l => columns.get(l)!.length), 1)

  orderedLayers.forEach((layer, colIdx) => {
    const ids = [...columns.get(layer)!].sort((a, b) => {
      const pa = preds.get(a) ?? []
      const pb = preds.get(b) ?? []
      const ya = pa.length ? pa.reduce((s, p) => s + (positioned.get(p)?.y ?? 0), 0) / pa.length : nodeMap.get(a)!.index
      const yb = pb.length ? pb.reduce((s, p) => s + (positioned.get(p)?.y ?? 0), 0) / pb.length : nodeMap.get(b)!.index
      return ya - yb || nodeMap.get(a)!.index - nodeMap.get(b)!.index
    })

    const x = colCount === 1 ? VIEW_W / 2 : PAD_X + (colIdx / (colCount - 1)) * usableW
    const n = ids.length
    ids.forEach((id, rowIdx) => {
      const kind = nodeMap.get(id)!.kind
      const y = n === 1 ? VIEW_H / 2 : PAD_Y + (rowIdx / (n - 1)) * usableH
      positioned.set(id, {
        id,
        kind,
        x: Number(x.toFixed(1)),
        y: Number(y.toFixed(1)),
        r: maxColLen >= 4 ? (kind === 'op' ? 3.2 : 3.6) : (kind === 'op' ? 4 : 4.6),
      })
    })
  })

  const wires: SchematicWire[] = []
  for (const e of rawEdges) {
    const from = positioned.get(e.from)
    const to = positioned.get(e.to)
    if (!from || !to) continue
    let path: string
    if (Math.abs(from.y - to.y) < 0.8) {
      path = `M ${from.x} ${from.y} L ${to.x} ${to.y}`
    } else {
      const mx = Number(((from.x + to.x) / 2).toFixed(1))
      path = `M ${from.x} ${from.y} L ${mx} ${from.y} L ${mx} ${to.y} L ${to.x} ${to.y}`
    }
    wires.push({ from: e.from, to: e.to, path })
  }

  // Count independent components to classify parallel vs serial vs dag
  const visited = new Set<string>()
  let components = 0
  for (const n of rawNodes) {
    if (visited.has(n.id)) continue
    components++
    const stack = [n.id]
    while (stack.length) {
      const cur = stack.pop()!
      if (visited.has(cur)) continue
      visited.add(cur)
      for (const next of [...(preds.get(cur) ?? []), ...(succs.get(cur) ?? [])]) {
        if (!visited.has(next)) stack.push(next)
      }
    }
  }

  let maxOpPerLayer = 0
  let maxActiveColLen = 0
  for (const layer of orderedLayers) {
    const ids = columns.get(layer)!
    const opCount = ids.filter(id => nodeMap.get(id)?.kind === 'op').length
    const activeCount = ids.filter(id => nodeMap.get(id)?.kind === 'op' || (succs.get(id)?.length ?? 0) > 0).length
    if (opCount > maxOpPerLayer) maxOpPerLayer = opCount
    if (activeCount > maxActiveColLen) maxActiveColLen = activeCount
  }

  const pattern: StageSchematicModel['pattern'] = (components >= 2 || maxOpPerLayer >= 2)
    ? 'parallel'
    : (maxActiveColLen >= 2 ? 'dag' : 'serial')

  return {
    pattern,
    nodes: [...positioned.values()],
    edges: wires,
    branchCount: Math.max(maxOpPerLayer, maxActiveColLen),
  }
}
