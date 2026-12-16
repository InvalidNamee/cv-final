import ELK, { type ElkExtendedEdge, type ElkNode, type ElkPort } from 'elkjs/lib/elk.bundled.js'
import type { PipelineProjection, ProjectedStage } from '../../core/pipeline/projection'
import type { DataNode, OperationVisualRole } from '../../core/schema/pipeline'
import {
  buildCompressedStageSlices,
  bodyHalfHeight,
  captionHeight,
  resolveOperationMetrics,
  resolveTensorBoxSize,
  type CompressedStageMetrics,
  type NodeBoxMetrics,
  type RuntimeSizingHint,
} from './tensorSizing'

export const MIN_ARROW_TAIL = 18
export const FLOW_LINE_COLOR = '#4b7a78'

export interface Point {
  x: number
  y: number
}

export interface SceneNode {
  key: string
  id: string
  kind: 'data' | 'operation' | 'stage'
  label: string
  stage?: string
  stageId?: string
  stageData?: ProjectedStage
  stepCount?: number
  color?: string
  data?: DataNode
  opNode?: { id: string; operationId: string; visualRole?: OperationVisualRole; label: string }
  metrics: NodeBoxMetrics
  compressed?: CompressedStageMetrics
  inputs: readonly string[]
  outputs: readonly string[]
  x: number
  y: number
  width: number
  height: number
  bodyCenterY: number
  opacity?: number
  exiting?: boolean
}

export interface SceneStageBox {
  id: string
  name: string
  color: string
  stepCount: number
  x: number
  y: number
  width: number
  height: number
  headerHeight: number
  opacity?: number
  exiting?: boolean
}

export interface SceneEdge {
  id: string
  from: string
  to: string
  port: string
  color: string
  start: Point
  end: Point
  points: readonly Point[]
  path: string
  isSkip: boolean
}

export function edgeHasArrowhead(edge: Pick<SceneEdge, 'to'>): boolean {
  return !edge.to.startsWith('op:')
}

export function operationBridge(node: SceneNode): readonly [Point, Point] {
  const y = node.y + node.bodyCenterY
  return [{ x: node.x, y }, { x: node.x + node.width, y }]
}

export interface GraphSceneLayout {
  signature: string
  width: number
  height: number
  nodes: readonly SceneNode[]
  stageBoxes: readonly SceneStageBox[]
  edges: readonly SceneEdge[]
  isPlaceholder: boolean
}

const elk = new ELK()
const CANVAS_PAD = 18
const STAGE_HEADER_PAD = 32
const STAGE_BOTTOM_PAD = 12
const STAGE_SIDE_PAD = 14
// 相邻层间距需大于两侧模块框内边距之和，保证相邻模块框之间仍有空隙
const DEFAULT_LAYER_GAP = 32
const EDGE_NODE_GAP = 8
const EDGE_EDGE_GAP = 12
const LAYER_GAP = 2 * STAGE_SIDE_PAD + 16

function collectDataMap(projection: PipelineProjection): Map<string, DataNode> {
  const map = new Map<string, DataNode>()
  for (const node of projection.inputs) map.set(node.id, node)
  for (const node of projection.outputs) map.set(node.id, node)
  for (const op of projection.graph) {
    for (const input of op.inputs) map.set(input.data.id, input.data)
    for (const output of op.outputs) map.set(output.data.id, output.data)
  }
  return map
}

function dedupeOrthogonalPoints(raw: readonly Point[]): Point[] {
  const deduped: Point[] = []
  for (const pt of raw) {
    const prev = deduped.at(-1)
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 0.25) {
      deduped.push({ x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10 })
    }
  }
  // Remove intermediate collinear points
  const simplified: Point[] = []
  for (const pt of deduped) {
    if (simplified.length >= 2) {
      const a = simplified[simplified.length - 2]
      const b = simplified[simplified.length - 1]
      const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - pt.x) < 0.5
      const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - pt.y) < 0.5
      if (sameX || sameY) simplified.pop()
    }
    simplified.push(pt)
  }
  return simplified
}

export function buildSvgPath(points: readonly Point[]): string {
  return points.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`).join(' ')
}

interface RawLink {
  id: string
  from: string
  to: string
  port: string
  color: string
}

interface VisibleGraphModel {
  signature: string
  nodes: SceneNode[]
  nodeMap: Map<string, SceneNode>
  links: RawLink[]
  expandedStages: ProjectedStage[]
}

function mainPathLinks(model: VisibleGraphModel, outputKey: string): Set<string> {
  const incoming = new Map<string, RawLink[]>()
  for (const link of model.links) {
    const links = incoming.get(link.to) ?? []
    links.push(link)
    incoming.set(link.to, links)
  }
  const memo = new Map<string, RawLink[]>()
  const visiting = new Set<string>()
  const longestPath = (key: string): RawLink[] => {
    if (memo.has(key)) return memo.get(key)!
    if (visiting.has(key)) return []
    visiting.add(key)
    let best: RawLink[] = []
    for (const link of incoming.get(key) ?? []) {
      const path = [...longestPath(link.from), link]
      if (path.length > best.length) best = path
    }
    visiting.delete(key)
    memo.set(key, best)
    return best
  }
  return new Set(longestPath(outputKey).map(link => link.id))
}

function createVisibleGraphModel(
  projection: PipelineProjection,
  collapsedStageIds?: ReadonlySet<string>,
  runtimeSizing?: Readonly<Record<string, RuntimeSizingHint>>,
): VisibleGraphModel {
  const dataMap = collectDataMap(projection)
  const boundaryOutputs = new Set(projection.outputs.map(output => output.id))
  const collapsedStageMap = new Map<string, ProjectedStage>()
  const foldedOpToStage = new Map<string, ProjectedStage>()
  const foldedDataToStage = new Map<string, ProjectedStage>()

  for (const stage of projection.stages) {
    if (!stage.collapsible || !collapsedStageIds?.has(stage.id)) continue
    collapsedStageMap.set(stage.id, stage)
    for (const opId of stage.operationNodeIds) foldedOpToStage.set(opId, stage)
    for (const dataId of stage.internalDataNodeIds) {
      if (!boundaryOutputs.has(dataId)) foldedDataToStage.set(dataId, stage)
    }
  }

  const stageNames = new Map<string, string>()
  const stageMeta = new Map<string, ProjectedStage>()
  for (const stage of projection.stages) {
    for (const opId of stage.operationNodeIds) {
      stageNames.set(opId, stage.name)
      if (stage.collapsible) stageMeta.set(opId, stage)
    }
    for (const dataId of stage.internalDataNodeIds) {
      if (stage.collapsible && !boundaryOutputs.has(dataId)) stageMeta.set(dataId, stage)
    }
  }

  const nodes: SceneNode[] = []
  const nodeMap = new Map<string, SceneNode>()

  function addNode(node: Omit<SceneNode, 'x' | 'y' | 'bodyCenterY'>) {
    if (nodeMap.has(node.key)) return nodeMap.get(node.key)!
    const topPad = node.kind === 'stage' ? 26 : 0
    const half = bodyHalfHeight(node.metrics)
    const caption = captionHeight(node.label, node.width, node.metrics.shapeLabel ?? node.compressed?.dimLabel)
    const entry: SceneNode = {
      ...node, x: 0, y: 0, bodyCenterY: topPad + half,
      height: Math.max(node.height, topPad + half * 2 + caption),
    }
    nodeMap.set(entry.key, entry)
    nodes.push(entry)
    return entry
  }

  const ensureDataNode = (data: DataNode): SceneNode => {
    const folded = foldedDataToStage.get(data.id)
    if (folded) return ensureStageNode(folded)
    const key = `data:${data.id}`
    const existing = nodeMap.get(key)
    if (existing) return existing
    const metrics = resolveTensorBoxSize(data, runtimeSizing?.[data.id])
    // 并行特征分支保留真实宽高比，给标签留足宽度。
    if (data.visual?.role === 'conv' && metrics.style.geometryKind === 'image-slab') {
      const scale = Math.min(1, 48 / metrics.boxHeight)
      metrics.boxDepth *= scale
      metrics.boxHeight *= scale
      metrics.layoutHeight = Math.ceil(metrics.boxHeight) + 46
    }
    const ownerStage = stageMeta.get(data.id)
    return addNode({
      key,
      id: data.id,
      kind: 'data',
      label: data.label,
      stageId: ownerStage?.id,
      color: ownerStage?.color ?? metrics.style.border,
      data,
      metrics,
      inputs: [],
      outputs: [],
      width: metrics.layoutWidth,
      height: metrics.layoutHeight,
    })
  }

  const ensureStageNode = (stage: ProjectedStage): SceneNode => {
    const key = `stage:${stage.id}`
    const existing = nodeMap.get(key)
    if (existing) return existing
    const compressed = buildCompressedStageSlices(stage, dataMap, runtimeSizing)
    const representativeId = stage.previewNodeIds[0]
    const metrics: NodeBoxMetrics = {
      boxWidth: compressed.boxWidth,
      boxHeight: compressed.boxHeight,
      boxDepth: compressed.boxDepth,
      layoutWidth: compressed.layoutWidth,
      layoutHeight: compressed.layoutHeight,
      style: { role: 'conv', fill: compressed.slices[0]?.fill ?? '#fde6b4', border: stage.color, geometryKind: 'compressed-stage' },
      shapeLabel: compressed.dimLabel,
      spatial: true,
    }
    return addNode({
      key,
      id: stage.id,
      kind: 'stage',
      label: stage.name,
      stageId: stage.id,
      stageData: stage,
      stepCount: stage.steps.length,
      color: stage.color,
      data: representativeId ? dataMap.get(representativeId) : undefined,
      metrics,
      compressed,
      inputs: [],
      outputs: [],
      width: compressed.layoutWidth,
      height: compressed.layoutHeight,
    })
  }

  for (const input of projection.inputs) ensureDataNode(input)

  for (const operation of projection.graph) {
    const folded = foldedOpToStage.get(operation.id)
    if (folded) {
      ensureStageNode(folded)
    } else {
      const ownerStage = stageMeta.get(operation.id)
      const metrics = resolveOperationMetrics(operation)
      addNode({
        key: `op:${operation.id}`,
        id: operation.id,
        kind: 'operation',
        label: operation.label,
        stage: stageNames.get(operation.id),
        stageId: ownerStage?.id,
        color: operation.color,
        opNode: operation,
        metrics,
        inputs: [],
        outputs: [],
        width: metrics.layoutWidth,
        height: metrics.layoutHeight,
      })
    }
    for (const input of operation.inputs) ensureDataNode(input.data)
    for (const output of operation.outputs) ensureDataNode(output.data)
  }

  for (const output of projection.outputs) ensureDataNode(output)

  // Rewire edges across collapsed stages and deduplicate
  const rawPairs: Array<{ from: string; to: string; port: string; color: string }> = []
  const seenEdgeKeys = new Set<string>()
  for (const operation of projection.graph) {
    const foldedOp = foldedOpToStage.get(operation.id)
    const opKey = foldedOp ? `stage:${foldedOp.id}` : `op:${operation.id}`
    for (const input of operation.inputs) {
      // 终点在组外保留，组内的后续统计不会从终点反向连回折叠卡片。
      if (foldedOp && foldedOpToStage.get(projection.producers[input.data.id]) === foldedOp) continue
      const foldedData = foldedDataToStage.get(input.data.id)
      const dataKey = foldedData ? `stage:${foldedData.id}` : `data:${input.data.id}`
      if (dataKey === opKey) continue
      const dedupeKey = `${dataKey}->${opKey}:${input.port}`
      if (seenEdgeKeys.has(dedupeKey)) continue
      seenEdgeKeys.add(dedupeKey)
      rawPairs.push({ from: dataKey, to: opKey, port: input.port, color: FLOW_LINE_COLOR })
    }
    for (const output of operation.outputs) {
      const foldedData = foldedDataToStage.get(output.data.id)
      const dataKey = foldedData ? `stage:${foldedData.id}` : `data:${output.data.id}`
      if (opKey === dataKey) continue
      const dedupeKey = `${opKey}->${dataKey}:${output.port}`
      if (seenEdgeKeys.has(dedupeKey)) continue
      seenEdgeKeys.add(dedupeKey)
      rawPairs.push({ from: opKey, to: dataKey, port: output.port, color: FLOW_LINE_COLOR })
    }
  }

  const links: RawLink[] = rawPairs.map((pair, idx) => {
    const fromNode = nodeMap.get(pair.from)
    const toNode = nodeMap.get(pair.to)
    if (fromNode && !fromNode.outputs.includes(pair.to)) {
      nodeMap.set(pair.from, { ...fromNode, outputs: [...fromNode.outputs, pair.to] })
    }
    if (toNode && !toNode.inputs.includes(pair.from)) {
      nodeMap.set(pair.to, { ...toNode, inputs: [...toNode.inputs, pair.from] })
    }
    return {
      id: `${pair.from}->${pair.to}:${pair.port}:${idx}`,
      from: pair.from,
      to: pair.to,
      port: pair.port,
      color: pair.color,
    }
  })

  // Keep `nodes` array synced with inputs/outputs
  const syncedNodes = nodes.map(n => nodeMap.get(n.key)!)
  const syncedMap = new Map(syncedNodes.map(n => [n.key, n]))
  const expandedStages = projection.stages.filter(stage =>
    stage.collapsible && !collapsedStageMap.has(stage.id)
    && syncedNodes.some(node => node.stageId === stage.id && node.kind !== 'stage'),
  )

  const collapsedKey = [...collapsedStageMap.keys()].sort().join(',')
  const sizingKey = syncedNodes.map(n => `${n.key}:${n.width}x${n.height}`).join('|')
  const signature = [
    syncedNodes.map(n => n.key).join(','),
    links.map(l => `${l.from}->${l.to}`).join(','),
    collapsedKey,
    sizingKey,
  ].join('#')

  return { signature, nodes: syncedNodes, nodeMap: syncedMap, links, expandedStages }
}

export function buildPlaceholderLayout(
  projection: PipelineProjection,
  collapsedStageIds?: ReadonlySet<string>,
  runtimeSizing?: Readonly<Record<string, RuntimeSizingHint>>,
): GraphSceneLayout {
  const model = createVisibleGraphModel(projection, collapsedStageIds, runtimeSizing)
  const primaryLinks = mainPathLinks(model, `data:${projection.outputs[0]?.id ?? ''}`)
  const primaryNodeKeys = new Set<string>()
  for (const link of model.links) {
    if (!primaryLinks.has(link.id)) continue
    primaryNodeKeys.add(link.from)
    primaryNodeKeys.add(link.to)
  }
  const preds = new Map<string, string[]>()
  for (const node of model.nodes) preds.set(node.key, [])
  for (const link of model.links) preds.get(link.to)?.push(link.from)

  const layers = new Map<string, number>()
  const visiting = new Set<string>()
  const assignLayer = (key: string): number => {
    if (layers.has(key)) return layers.get(key)!
    if (visiting.has(key)) return 0
    visiting.add(key)
    const p = preds.get(key) ?? []
    const l = p.length ? Math.max(...p.map(assignLayer)) + 1 : 0
    visiting.delete(key)
    layers.set(key, l)
    return l
  }
  for (const node of model.nodes) assignLayer(node.key)

  const cols = new Map<number, SceneNode[]>()
  for (const node of model.nodes) {
    const l = layers.get(node.key) ?? 0
    const list = cols.get(l) ?? []
    list.push(node)
    cols.set(l, list)
  }

  let cursorX = CANVAS_PAD + 8
  const positionedNodes: SceneNode[] = []
  const posMap = new Map<string, SceneNode>()
  const sortedCols = [...cols.keys()].sort((a, b) => a - b)

  for (const colIdx of sortedCols) {
    const colNodes = [...cols.get(colIdx)!].sort((a, b) => Number(primaryNodeKeys.has(b.key)) - Number(primaryNodeKeys.has(a.key)))
    const colWidth = Math.max(...colNodes.map(n => n.width), 72)
    const baselineY = CANVAS_PAD + 90
    let cursorY = colNodes.some(node => primaryNodeKeys.has(node.key))
      ? baselineY - colNodes[0].bodyCenterY
      : CANVAS_PAD + 34
    for (const node of colNodes) {
      const placed: SceneNode = {
        ...node,
        x: Math.round(cursorX + (colWidth - node.width) / 2),
        y: cursorY,
      }
      positionedNodes.push(placed)
      posMap.set(placed.key, placed)
      cursorY += placed.height + 18
    }
    cursorX += colWidth + 46
  }

  const stageBoxes: SceneStageBox[] = []
  for (const stage of model.expandedStages) {
    const children = positionedNodes.filter(n => n.stageId === stage.id && n.kind !== 'stage')
    if (!children.length) continue
    const minX = Math.min(...children.map(c => c.x)) - 14
    const minY = Math.min(...children.map(c => c.y)) - 32
    const maxX = Math.max(...children.map(c => c.x + c.width)) + 14
    const maxY = Math.max(...children.map(c => c.y + c.height)) + 12
    stageBoxes.push({
      id: stage.id,
      name: stage.name,
      color: stage.color,
      stepCount: stage.steps.length,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      headerHeight: 26,
    })
  }

  const edges: SceneEdge[] = model.links.map(link => {
    const from = posMap.get(link.from)!
    const to = posMap.get(link.to)!
    const sx = from.x + from.width
    const sy = from.y + from.bodyCenterY
    const ex = to.x
    const ey = to.y + to.bodyCenterY
    const midX = Math.min(ex - MIN_ARROW_TAIL, Math.round((sx + ex) / 2))
    const rawPts: Point[] = Math.abs(sy - ey) < 1
      ? [{ x: sx, y: sy }, { x: ex, y: ey }]
      : [{ x: sx, y: sy }, { x: midX, y: sy }, { x: midX, y: ey }, { x: ex, y: ey }]
    const points = dedupeOrthogonalPoints(rawPts)
    const isSkip = ex - sx > 180 || to.opNode?.visualRole === 'add' || to.opNode?.visualRole === 'concat'
    return {
      id: link.id,
      from: link.from,
      to: link.to,
      port: link.port,
      color: link.color,
      start: points[0],
      end: points[points.length - 1],
      points,
      path: buildSvgPath(points),
      isSkip,
    }
  })

  const maxX = Math.max(0, ...positionedNodes.map(n => n.x + n.width), ...stageBoxes.map(b => b.x + b.width))
  const maxY = Math.max(0, ...edges.flatMap(e => e.points.map(p => p.y)), ...positionedNodes.map(n => n.y + n.height), ...stageBoxes.map(b => b.y + b.height))

  return {
    signature: model.signature,
    width: Math.max(240, maxX + CANVAS_PAD),
    height: Math.max(180, maxY + CANVAS_PAD),
    nodes: positionedNodes,
    stageBoxes,
    edges,
    isPlaceholder: true,
  }
}

function buildElkLeaf(node: SceneNode, links: readonly RawLink[]): ElkNode {
  const inLinks = links.filter(l => l.to === node.key)
  const outLinks = links.filter(l => l.from === node.key)
  // 多输出算子的竖向分支须在标签外转弯。仅扩展 ELK 路由边界，保持图标锚点紧凑。
  const width = node.kind === 'operation' && outLinks.length > 1 ? node.width + 32 : node.width
  // 同一节点的分支共用中心锚点，避免短支线在图标边缘交叉。
  const ports: ElkPort[] = [
    ...inLinks.map((l, idx) => ({
      id: `${node.key}:in:${l.id}`,
      x: 0,
      y: node.bodyCenterY,
      width: 0,
      height: 0,
      layoutOptions: { 'elk.port.side': 'WEST', 'elk.port.index': String(idx) },
    })),
    ...outLinks.map((l, idx) => ({
      id: `${node.key}:out:${l.id}`,
      x: width,
      y: node.bodyCenterY,
      width: 0,
      height: 0,
      layoutOptions: { 'elk.port.side': 'EAST', 'elk.port.index': String(idx) },
    })),
  ]

  return {
    id: node.key,
    width,
    height: node.height,
    ports,
    layoutOptions: {
      'elk.portConstraints': 'FIXED_POS',
    },
  }
}

/** 层间距需容纳产物端完整箭头末段，以及最大扇出时并排的竖线 */
function layerGap(model: VisibleGraphModel) {
  const fanOut = new Map<string, number>()
  for (const link of model.links) fanOut.set(link.from, (fanOut.get(link.from) ?? 0) + 1)
  const maxFanOut = Math.max(1, ...fanOut.values())
  const forArrows = MIN_ARROW_TAIL + EDGE_NODE_GAP + EDGE_EDGE_GAP * (maxFanOut - 1) + 6
  return Math.max(model.expandedStages.length ? LAYER_GAP : DEFAULT_LAYER_GAP, forArrows)
}

function buildStageBoxes(stages: readonly ProjectedStage[], nodes: readonly SceneNode[]): SceneStageBox[] {
  const boxes = stages.flatMap(stage => {
    const members = nodes.filter(node => node.stageId === stage.id && node.kind !== 'stage')
    if (!members.length) return []
    const minX = Math.min(...members.map(node => node.x)) - STAGE_SIDE_PAD
    const minY = Math.min(...members.map(node => node.y)) - STAGE_HEADER_PAD
    const maxX = Math.max(...members.map(node => node.x + node.width)) + STAGE_SIDE_PAD
    const maxY = Math.max(...members.map(node => node.y + node.height)) + STAGE_BOTTOM_PAD
    return [{
      id: stage.id,
      name: stage.name,
      color: stage.color,
      stepCount: stage.steps.length,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      headerHeight: 26,
    }]
  })
  // 同行阶段共用标题基线，跨层连接只能从标题下方经过。
  const ordered = [...boxes].sort((a, b) => a.x - b.x)
  if (ordered.every((box, i) => !i || ordered[i - 1].x + ordered[i - 1].width <= box.x)) {
    for (const box of boxes) {
      box.height += box.y - CANVAS_PAD
      box.y = CANVAS_PAD
    }
  }
  return boxes
}

/**
 * 为展开模块的成员分配 ELK 分区：同一模块的节点占据连续的若干层，
 * 模块之间、模块与外部节点之间按层先后错开，模块框因此不会互相重叠。
 * 若分组顺序与连线方向冲突，返回 undefined 回退为不分区。
 */
function stagePartitions(model: VisibleGraphModel): Map<string, number> | undefined {
  const expanded = new Set(model.expandedStages.map(stage => stage.id))
  if (!expanded.size) return undefined
  const groupOf = (node: SceneNode) =>
    node.kind !== 'stage' && node.stageId && expanded.has(node.stageId) ? `stage:${node.stageId}` : `node:${node.key}`

  const preds = new Map<string, string[]>()
  for (const node of model.nodes) preds.set(node.key, [])
  for (const link of model.links) preds.get(link.to)?.push(link.from)
  const layers = new Map<string, number>()
  const visiting = new Set<string>()
  const layerOf = (key: string): number => {
    const known = layers.get(key)
    if (known !== undefined) return known
    if (visiting.has(key)) return 0
    visiting.add(key)
    const list = preds.get(key) ?? []
    const layer = list.length ? Math.max(...list.map(layerOf)) + 1 : 0
    visiting.delete(key)
    layers.set(key, layer)
    return layer
  }

  // 分组之间做拓扑排序；无依赖时按成员平均层号排先后。存在环则放弃分区。
  const byKey = new Map(model.nodes.map(node => [node.key, node]))
  const layerSum = new Map<string, { sum: number; count: number }>()
  for (const node of model.nodes) {
    const entry = layerSum.get(groupOf(node)) ?? { sum: 0, count: 0 }
    entry.sum += layerOf(node.key)
    entry.count += 1
    layerSum.set(groupOf(node), entry)
  }
  const average = (group: string) => layerSum.get(group)!.sum / layerSum.get(group)!.count
  const next = new Map<string, Set<string>>()
  const indegree = new Map<string, number>()
  for (const group of layerSum.keys()) {
    next.set(group, new Set())
    indegree.set(group, 0)
  }
  for (const link of model.links) {
    const from = groupOf(byKey.get(link.from)!)
    const to = groupOf(byKey.get(link.to)!)
    if (from === to || next.get(from)!.has(to)) continue
    next.get(from)!.add(to)
    indegree.set(to, indegree.get(to)! + 1)
  }
  const ready = [...indegree].filter(([, degree]) => degree === 0).map(([group]) => group)
  const ordinal = new Map<string, number>()
  while (ready.length) {
    ready.sort((a, b) => average(a) - average(b))
    const group = ready.shift()!
    ordinal.set(group, ordinal.size)
    for (const target of next.get(group)!) {
      indegree.set(target, indegree.get(target)! - 1)
      if (indegree.get(target) === 0) ready.push(target)
    }
  }
  if (ordinal.size !== layerSum.size) return undefined
  return new Map(model.nodes.map(node => [node.key, ordinal.get(groupOf(node))!]))
}

// 同一对算子之间的并行特征共用两条竖线，排列顺序与输出端口一致。
function centerFeatureBranches(nodes: SceneNode[], edges: SceneEdge[]) {
  const byKey = new Map(nodes.map(node => [node.key, node]))
  let changed = false
  for (const source of nodes) {
    if (source.outputs.length < 3) continue
    const branches = source.outputs.map(key => byKey.get(key)!)
    const target = byKey.get(branches[0].outputs[0])
    if (!target || !branches.every(node => node.kind === 'data' && node.metrics.style.role === 'conv'
      && node.inputs.length === 1 && node.outputs.length === 1 && node.outputs[0] === target.key)) continue
    const center = source.y + source.bodyCenterY
    const pitch = Math.max(...branches.map(node => node.height)) + 12
    const left = source.x + source.width + 36
    const right = target.x - 30
    branches.forEach((node, i) => {
      const y = center + (i - (branches.length - 1) / 2) * pitch
      node.y = y - node.bodyCenterY
      for (const edge of edges) {
        if (edge.to !== node.key && edge.from !== node.key) continue
        const incoming = edge.to === node.key
        const x = incoming ? left : right
        if (incoming) edge.end = { x: node.x, y }
        else edge.start = { x: node.x + node.width, y }
        edge.points = dedupeOrthogonalPoints([edge.start, { x, y: edge.start.y }, { x, y: edge.end.y }, edge.end])
      }
    })
    changed = true
  }
  if (!changed) return
  const top = Math.min(...nodes.map(n => n.y), ...edges.flatMap(e => e.points.map(p => p.y)))
  const offset = CANVAS_PAD + STAGE_HEADER_PAD - top
  for (const node of nodes) node.y += offset
  for (const edge of edges) {
    edge.points = edge.points.map(p => ({ x: p.x, y: p.y + offset }))
    edge.start = edge.points[0]
    edge.end = edge.points[edge.points.length - 1]
    edge.path = buildSvgPath(edge.points)
  }
}

function crossingCount(edges: readonly SceneEdge[]) {
  const segments = edges.flatMap(({ points }) => points.slice(1).map((b, i) => ({ a: points[i], b })))
  const vertical = segments.filter(({ a, b }) => a.x === b.x)
  let count = 0
  for (const { a, b } of segments) {
    if (a.y !== b.y) continue
    for (const { a: c, b: d } of vertical) {
      // 端点处的汇合、分叉不算交叉。
      if (c.x > Math.min(a.x, b.x) && c.x < Math.max(a.x, b.x)
        && a.y > Math.min(c.y, d.y) && a.y < Math.max(c.y, d.y)) count++
    }
  }
  return count
}

export async function computeElkLayout(
  projection: PipelineProjection,
  collapsedStageIds?: ReadonlySet<string>,
  runtimeSizing?: Readonly<Record<string, RuntimeSizingHint>>,
): Promise<GraphSceneLayout> {
  const model = createVisibleGraphModel(projection, collapsedStageIds, runtimeSizing)
  if (!model.nodes.length) return buildPlaceholderLayout(projection, collapsedStageIds, runtimeSizing)
  const output = `data:${projection.outputs[0]?.id ?? ''}`
  const primaryLinks = mainPathLinks(model, output)
  let best = await routeGraph(model, primaryLinks, 1)
  // ELK 的层排序有多个等价解，按最终屏幕折线复核。限制大图重复布局的开销。
  if (model.links.length > 80) return best
  let count = crossingCount(best.edges)
  for (let seed = 2; count && seed <= 5; seed++) {
    const candidate = await routeGraph(model, primaryLinks, seed)
    const next = crossingCount(candidate.edges)
    if (next < count) {
      best = candidate
      count = next
    }
  }
  return best
}

async function routeGraph(model: VisibleGraphModel, primaryLinks: ReadonlySet<string>, seed: number): Promise<GraphSceneLayout> {
  const partitions = stagePartitions(model)
  const rootChildren: ElkNode[] = model.nodes.map(node => {
    const leaf = buildElkLeaf(node, model.links)
    const partition = partitions?.get(node.key)
    if (partition !== undefined) leaf.layoutOptions = { ...leaf.layoutOptions, 'elk.partitioning.partition': String(partition) }
    return leaf
  })

  const elkEdges: ElkExtendedEdge[] = model.links.map(link => ({
    id: link.id,
    sources: [`${link.from}:out:${link.id}`],
    targets: [`${link.to}:in:${link.id}`],
    layoutOptions: primaryLinks.has(link.id)
      ? { 'elk.layered.priority.straightness': '1000' }
      : undefined,
  }))

  const elkInput: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.randomSeed': String(seed),
      ...(partitions ? { 'elk.partitioning.activate': 'true' } : {}),
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.spacing.nodeNode': '22',
      'elk.layered.spacing.nodeNodeBetweenLayers': String(layerGap(model)),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(EDGE_NODE_GAP),
      'elk.spacing.edgeNode': '16',
      'elk.spacing.edgeEdge': '12',
      'elk.spacing.componentComponent': '28',
      'elk.padding': `[top=${CANVAS_PAD + 32},left=${CANVAS_PAD + 14},bottom=${CANVAS_PAD},right=${CANVAS_PAD}]`,
    },
    children: rootChildren,
    edges: elkEdges,
  }

  const laidOut = await elk.layout(elkInput)

  const absCoords = new Map<string, { x: number; y: number; width: number; height: number }>()
  const containerOffsets = new Map<string, Point>()
  const extractedEdges: ElkExtendedEdge[] = []

  function walk(node: ElkNode, offsetX: number, offsetY: number) {
    const x = Math.round((node.x ?? 0) + offsetX)
    const y = Math.round((node.y ?? 0) + offsetY)
    if (node.id !== 'root') {
      absCoords.set(node.id, { x, y, width: Math.round(node.width ?? 0), height: Math.round(node.height ?? 0) })
    }
    const originX = node.id === 'root' ? 0 : x
    const originY = node.id === 'root' ? 0 : y
    containerOffsets.set(node.id, { x: originX, y: originY })
    for (const child of node.children ?? []) walk(child, originX, originY)
    for (const edge of node.edges ?? []) {
      const containerId = edge.container ?? node.id
      if (!containerOffsets.has(containerId)) containerOffsets.set(containerId, { x: originX, y: originY })
      extractedEdges.push({ ...edge, container: containerId })
    }
  }
  walk(laidOut, 0, 0)

  const positionedNodes = model.nodes.map((node): SceneNode => {
    const box = absCoords.get(node.key)
    return {
      ...node,
      x: box?.x ?? 0,
      y: box?.y ?? 0,
    }
  })

  // 将主干节点精确对齐到同一水平基线，消除 ELK 取整与奇偶高度带来的 1–2px 阶梯。
  const primaryNodeKeys = new Set<string>()
  for (const link of model.links) {
    if (!primaryLinks.has(link.id)) continue
    primaryNodeKeys.add(link.from)
    primaryNodeKeys.add(link.to)
  }
  const primaryCenters = positionedNodes
    .filter(n => primaryNodeKeys.has(n.key))
    .map(n => n.y + n.bodyCenterY)
    .sort((a, b) => a - b)
  if (primaryCenters.length > 0) {
    const baselineY = Math.round(primaryCenters[Math.floor(primaryCenters.length / 2)])
    for (const node of positionedNodes) {
      if (!primaryNodeKeys.has(node.key)) continue
      const dy = baselineY - (node.y + node.bodyCenterY)
      if (Math.abs(dy) <= 4) node.y += dy
    }
  }
  const posMap = new Map(positionedNodes.map(n => [n.key, n]))


  const horizontalSegmentClear = (x0: number, x1: number, y: number, fromKey: string, toKey: string) => {
    const minX = Math.min(x0, x1)
    const maxX = Math.max(x0, x1)
    for (const node of positionedNodes) {
      if (node.key === fromKey || node.key === toKey) continue
      if (maxX > node.x + 1 && minX < node.x + node.width - 1 && y > node.y + 1 && y < node.y + node.height - 1) {
        return false
      }
    }
    return true
  }

  const linkMap = new Map(model.links.map(l => [l.id, l]))
  const edges: SceneEdge[] = extractedEdges.map(edge => {
    const meta = linkMap.get(edge.id)!
    const offset = containerOffsets.get(edge.container ?? 'root') ?? { x: 0, y: 0 }
    const from = posMap.get(meta.from)!
    const to = posMap.get(meta.to)!
    const fromPortY = from.y + from.bodyCenterY
    const toPortY = to.y + to.bodyCenterY
    const sx = from.x + from.width
    const ex = to.x
    const section = edge.sections?.[0]
    let rawPts: Point[] = []
    if (section) {
      rawPts = [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ].map(pt => ({ x: pt.x + offset.x, y: pt.y + offset.y }))
    } else {
      rawPts = [
        { x: sx, y: fromPortY },
        { x: ex, y: toPortY },
      ]
    }

    let points: Point[]
    if (sx < ex && Math.abs(fromPortY - toPortY) <= 0.5 && horizontalSegmentClear(sx, ex, fromPortY, meta.from, meta.to)) {
      points = [{ x: sx, y: fromPortY }, { x: ex, y: fromPortY }]
    } else {
      const snapped = dedupeOrthogonalPoints(rawPts)
      if (snapped.length >= 2) {
        const origFirstHoriz = Math.abs(snapped[0].y - snapped[1].y) < 1
        const origLastHoriz = Math.abs(snapped[snapped.length - 1].y - snapped[snapped.length - 2].y) < 1
        snapped[0] = { x: sx, y: fromPortY }
        if (snapped.length > 2 && origFirstHoriz) snapped[1] = { x: snapped[1].x, y: fromPortY }
        snapped[snapped.length - 1] = { x: ex, y: toPortY }
        if (snapped.length > 2 && origLastHoriz) snapped[snapped.length - 2] = { x: snapped[snapped.length - 2].x, y: toPortY }
      }
      if (snapped.length === 2 && Math.abs(snapped[0].y - snapped[1].y) >= 0.5) {
        const midX = Math.min(ex - MIN_ARROW_TAIL, Math.round((sx + ex) / 2))
        points = dedupeOrthogonalPoints([snapped[0], { x: midX, y: fromPortY }, { x: midX, y: toPortY }, snapped[1]])
      } else {
        points = dedupeOrthogonalPoints(snapped)
      }
    }
    // 双输入复用到下游阶段时，优先沿输入所在的空行直达目标附近。
    if (from.kind === 'data' && !from.inputs.length && points.length > 4 && fromPortY !== toPortY) {
      const turn = points[points.length - 2].x
      const blocked = positionedNodes.some(n => n.x < turn && n.x + n.width > turn
        && n.y < Math.max(fromPortY, toPortY) && n.y + n.height > Math.min(fromPortY, toPortY))
      if (!blocked && turn > sx && horizontalSegmentClear(sx, turn, fromPortY, meta.from, meta.to)) {
        points = [points[0], { x: turn, y: fromPortY }, ...points.slice(-2)]
      }
    }
    // 跨层边有时先绕到主干另一侧再折返。沿外侧水平段直接出发。
    if (points.length >= 8) {
      const exit = points[1].x
      const lane = points[points.length - 3]
      if (lane.x > exit && horizontalSegmentClear(exit, lane.x, lane.y, meta.from, meta.to)
        && !positionedNodes.some(n => n.x < exit && n.x + n.width > exit
          && n.y < Math.max(fromPortY, lane.y) && n.y + n.height > Math.min(fromPortY, lane.y))) {
        points = dedupeOrthogonalPoints([points[0], points[1], { x: exit, y: lane.y }, ...points.slice(-3)])
      }
    }
    const start = points[0]
    const end = points[points.length - 1]
    const dx = end.x - start.x
    const dy = Math.abs(end.y - start.y)
    const isSkip = dx > 180 || (dy > 44 && to.kind === 'operation' && (to.opNode?.visualRole === 'add' || to.opNode?.visualRole === 'concat'))

    return {
      id: meta.id,
      from: meta.from,
      to: meta.to,
      port: meta.port,
      color: meta.color,
      start,
      end,
      points,
      path: buildSvgPath(points),
      isSkip,
    }
  })

  centerFeatureBranches(positionedNodes, edges)
  const stageBoxes = buildStageBoxes(model.expandedStages, positionedNodes)
  const maxX = Math.max(0, ...positionedNodes.map(n => n.x + n.width), ...stageBoxes.map(b => b.x + b.width))
  const maxY = Math.max(0, ...edges.flatMap(e => e.points.map(p => p.y)), ...positionedNodes.map(n => n.y + n.height), ...stageBoxes.map(b => b.y + b.height))

  return {
    signature: model.signature,
    width: Math.max(240, maxX + CANVAS_PAD),
    height: Math.max(180, maxY + CANVAS_PAD),
    nodes: positionedNodes,
    stageBoxes,
    edges,
    isPlaceholder: false,
  }
}
