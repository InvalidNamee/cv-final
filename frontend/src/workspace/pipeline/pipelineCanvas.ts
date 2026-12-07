import type { PipelineProjection, ProjectedStage } from '../../core/pipeline/projection'
import type { DataNode } from '../../core/schema/pipeline'

export const AXIS_Y_SLOPE = 0
export const MIN_ARROW_TAIL = 14

export interface CanvasNode {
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
  inputs: readonly string[]
  outputs: readonly string[]
  layer: number
  zIndex: number
  x: number
  y: number
  width: number
  height: number
}

export interface CanvasStageBox {
  id: string
  name: string
  color: string
  stepCount: number
  x: number
  y: number
  width: number
  height: number
  headerHeight: number
}

export interface CanvasEdge {
  id: string
  from: string
  to: string
  port: string
  color: string
  start: Point
  end: Point
  points: readonly Point[]
  path: string
}

export interface Point { x: number; y: number }

const dataWidth = 88
const dataHeight = 136
const opWidth = 60
const opHeight = 56
const stageWidth = 128
const stageHeight = 148
const baseColumnGap = 28
const rowGap = 10
const padding = 14

const boxPadX = 8
const boxPadTop = 28
const boxPadBottom = 8
const boxHeaderHeight = 24
const stageBoxGap = 14

function anchorOffset(node: Pick<CanvasNode, 'kind'>, index: number, total: number) {
  if (node.kind === 'data') {
    if (total <= 1) return 54
    const top = 32
    const bottom = 78
    return top + (index / (total - 1)) * (bottom - top)
  }
  if (node.kind === 'stage') {
    if (total <= 1) return 74
    const top = 42
    const bottom = 106
    return top + (index / (total - 1)) * (bottom - top)
  }
  if (total <= 1) return 20
  const top = 12
  const bottom = 28
  return top + (index / (total - 1)) * (bottom - top)
}

function anchorY(node: CanvasNode, index: number, total: number) {
  return node.y + anchorOffset(node, index, total)
}

function dedupePoints(points: Point[]) {
  const result: Point[] = []
  for (const point of points) {
    const prev = result.at(-1)
    if (!prev || Math.hypot(point.x - prev.x, point.y - prev.y) > 0.01) {
      result.push({ x: point.x, y: point.y })
    }
  }
  return result
}

interface RawLink {
  from: string
  to: string
  port: string
  color: string
  fromPortIndex: number
  fromPortTotal: number
  toPortIndex: number
  toPortTotal: number
  /** Preserves original op<->data port anchoring semantics when neither endpoint is folded */
  input: boolean
}

export function layoutPipeline(
  projection: PipelineProjection,
  collapsedStageIds?: ReadonlySet<string>,
) {
  const collapsibleMap = new Map(
    projection.stages.filter(stage => stage.collapsible).map(stage => [stage.id, stage]),
  )
  const activeCollapsed = new Set(
    [...(collapsedStageIds ?? [])].filter(id => collapsibleMap.has(id)),
  )

  const nodeRedirect = new Map<string, string>()
  const stageOfNode = new Map<string, ProjectedStage>()

  for (const stage of collapsibleMap.values()) {
    const isCollapsed = activeCollapsed.has(stage.id)
    const stageKey = 'stage:' + stage.id
    for (const opId of stage.operationNodeIds) {
      const k = 'operation:' + opId
      stageOfNode.set(k, stage)
      if (isCollapsed) nodeRedirect.set(k, stageKey)
    }
    for (const dataId of stage.internalDataNodeIds) {
      const k = 'data:' + dataId
      stageOfNode.set(k, stage)
      if (isCollapsed) nodeRedirect.set(k, stageKey)
    }
  }

  const nodes = new Map<string, CanvasNode>()
  const links: RawLink[] = []

  function ensureDataNode(node: DataNode, layer = 0) {
    const key = 'data:' + node.id
    let entry = nodes.get(key)
    if (!entry) {
      entry = {
        key,
        id: node.id,
        kind: 'data',
        label: node.label,
        stageId: stageOfNode.get(key)?.id,
        data: node,
        inputs: [],
        outputs: [],
        layer,
        zIndex: 10 + layer,
        x: 0,
        y: 0,
        width: dataWidth,
        height: dataHeight,
      }
      nodes.set(key, entry)
    }
    return entry
  }

  function ensureStageNode(stage: ProjectedStage) {
    const key = 'stage:' + stage.id
    let entry = nodes.get(key)
    if (!entry) {
      entry = {
        key,
        id: stage.id,
        kind: 'stage',
        label: stage.name,
        stage: stage.name,
        stageId: stage.id,
        stageData: stage,
        stepCount: stage.operationNodeIds.length,
        color: stage.color,
        inputs: stage.inputNodeIds,
        outputs: stage.outputNodeIds,
        layer: 0,
        zIndex: 10,
        x: 0,
        y: 0,
        width: stageWidth,
        height: stageHeight,
      }
      nodes.set(key, entry)
    }
    return entry
  }

  for (const stageId of activeCollapsed) {
    ensureStageNode(collapsibleMap.get(stageId)!)
  }

  for (const node of projection.inputs) {
    const rawKey = 'data:' + node.id
    if (!nodeRedirect.has(rawKey)) ensureDataNode(node)
  }

  const seenStageEdges = new Set<string>()
  for (const operation of projection.graph) {
    const rawOpKey = 'operation:' + operation.id
    const opRedirect = nodeRedirect.get(rawOpKey)
    if (!opRedirect) {
      const inputs = operation.inputs.map(input => {
        const rawIn = 'data:' + input.data.id
        const redirected = nodeRedirect.get(rawIn)
        return redirected ? nodes.get(redirected)! : ensureDataNode(input.data)
      })
      const layer = inputs.length ? Math.max(...inputs.map(input => input.layer)) + 1 : 0
      nodes.set(rawOpKey, {
        key: rawOpKey,
        id: operation.id,
        kind: 'operation',
        label: operation.label,
        stage: operation.stage,
        stageId: stageOfNode.get(rawOpKey)?.id,
        color: operation.color,
        inputs: operation.inputs.map(input => input.port),
        outputs: operation.outputs.map(output => output.port),
        layer,
        zIndex: 10 + layer,
        x: 0,
        y: 0,
        width: opWidth,
        height: opHeight,
      })
    }

    operation.inputs.forEach((input, portIndex) => {
      const rawFrom = 'data:' + input.data.id
      const from = nodeRedirect.get(rawFrom) ?? rawFrom
      const to = opRedirect ?? rawOpKey
      if (from === to) return
      if (!nodeRedirect.has(rawFrom)) ensureDataNode(input.data)

      const involvesStage = from.startsWith('stage:') || to.startsWith('stage:')
      if (involvesStage) {
        const edgeId = `${from}=>${to}`
        if (seenStageEdges.has(edgeId)) return
        seenStageEdges.add(edgeId)
      }
      links.push({
        from,
        to,
        port: input.port,
        color: involvesStage ? (nodes.get(from)?.color ?? nodes.get(to)?.color ?? operation.color) : operation.color,
        fromPortIndex: 0,
        fromPortTotal: 1,
        toPortIndex: portIndex,
        toPortTotal: operation.inputs.length,
        input: !involvesStage,
      })
    })

    operation.outputs.forEach((output, portIndex) => {
      const rawTo = 'data:' + output.data.id
      const from = opRedirect ?? rawOpKey
      const to = nodeRedirect.get(rawTo) ?? rawTo
      if (from === to) return
      if (!nodeRedirect.has(rawTo)) {
        const opNode = nodes.get(rawOpKey)
        const target = ensureDataNode(output.data, (opNode?.layer ?? 0) + 1)
        target.layer = Math.max(target.layer, (opNode?.layer ?? 0) + 1)
        target.zIndex = 10 + target.layer
      }

      const involvesStage = from.startsWith('stage:') || to.startsWith('stage:')
      if (involvesStage) {
        const edgeId = `${from}=>${to}`
        if (seenStageEdges.has(edgeId)) return
        seenStageEdges.add(edgeId)
      }
      links.push({
        from,
        to,
        port: output.port,
        color: involvesStage ? (nodes.get(from)?.color ?? nodes.get(to)?.color ?? operation.color) : operation.color,
        fromPortIndex: portIndex,
        fromPortTotal: operation.outputs.length,
        toPortIndex: 0,
        toPortTotal: 1,
        input: false,
      })
    })
  }

  // Recompute longest-path topological layers cleanly whenever any stage is collapsed
  if (activeCollapsed.size > 0) {
    const preds = new Map<string, string[]>()
    const indeg = new Map<string, number>()
    const succs = new Map<string, string[]>()
    for (const key of nodes.keys()) {
      preds.set(key, [])
      succs.set(key, [])
      indeg.set(key, 0)
    }
    for (const link of links) {
      preds.get(link.to)!.push(link.from)
      succs.get(link.from)!.push(link.to)
      indeg.set(link.to, (indeg.get(link.to) ?? 0) + 1)
    }
    const queue = [...nodes.keys()].filter(k => (indeg.get(k) ?? 0) === 0)
    const topo: string[] = []
    while (queue.length) {
      const cur = queue.shift()!
      topo.push(cur)
      for (const nxt of succs.get(cur) ?? []) {
        const nextDeg = (indeg.get(nxt) ?? 0) - 1
        indeg.set(nxt, nextDeg)
        if (nextDeg === 0) queue.push(nxt)
      }
    }
    for (const key of topo) {
      const node = nodes.get(key)!
      const p = preds.get(key)!
      node.layer = p.length ? Math.max(...p.map(pk => nodes.get(pk)!.layer + 1)) : 0
      node.zIndex = 10 + node.layer
    }

    // Recompute balanced port indices on links attached to stage nodes
    const outByNode = new Map<string, RawLink[]>()
    const inByNode = new Map<string, RawLink[]>()
    for (const link of links) {
      if (link.from.startsWith('stage:')) {
        const list = outByNode.get(link.from) ?? []
        list.push(link)
        outByNode.set(link.from, list)
      }
      if (link.to.startsWith('stage:')) {
        const list = inByNode.get(link.to) ?? []
        list.push(link)
        inByNode.set(link.to, list)
      }
    }
    for (const list of outByNode.values()) {
      list.forEach((l, i) => { l.fromPortIndex = i; l.fromPortTotal = list.length })
    }
    for (const list of inByNode.values()) {
      list.forEach((l, i) => { l.toPortIndex = i; l.toPortTotal = list.length })
    }
  }

  const columns = new Map<number, CanvasNode[]>()
  for (const node of nodes.values()) {
    const column = columns.get(node.layer) ?? []
    column.push(node)
    columns.set(node.layer, column)
  }

  const orderedLayers = [...columns.keys()].sort((a, b) => a - b)

  // Count lanes needed per gap (between layer and layer+1) so every arrow tail >= MIN_ARROW_TAIL
  const adjGapCount = new Map<number, number>()
  const skipOutGapCount = new Map<number, number>()
  const skipInGapCount = new Map<number, number>()
  for (const link of links) {
    const source = nodes.get(link.from)!
    const target = nodes.get(link.to)!
    if (target.layer === source.layer + 1) {
      adjGapCount.set(source.layer, (adjGapCount.get(source.layer) ?? 0) + 1)
    } else {
      skipOutGapCount.set(source.layer, (skipOutGapCount.get(source.layer) ?? 0) + 1)
      skipInGapCount.set(target.layer - 1, (skipInGapCount.get(target.layer - 1) ?? 0) + 1)
    }
  }

  function expandedStageOf(node: CanvasNode): string | undefined {
    if (node.kind === 'stage' || !node.stageId || activeCollapsed.has(node.stageId)) return undefined
    return node.stageId
  }

  const layerX = new Map<number, number>()
  const layerWidth = new Map<number, number>()
  let cursorX = padding
  for (let idx = 0; idx < orderedLayers.length; idx++) {
    const layer = orderedLayers[idx]
    layerX.set(layer, cursorX)
    const column = columns.get(layer)!
    const colWidth = Math.max(...column.map(node => node.width))
    layerWidth.set(layer, colWidth)
    const lanes = Math.max(adjGapCount.get(layer) ?? 0, (skipOutGapCount.get(layer) ?? 0) + (skipInGapCount.get(layer) ?? 0))

    // Add breathing room when an expanded stage box boundary falls in this gap
    const nextLayer = orderedLayers[idx + 1]
    const nextColumn = nextLayer !== undefined ? (columns.get(nextLayer) ?? []) : []
    const curBoxes = new Set(column.map(expandedStageOf).filter(Boolean))
    const nextBoxes = new Set(nextColumn.map(expandedStageOf).filter(Boolean))
    let crossesBoxBoundary = false
    for (const b of curBoxes) if (!nextBoxes.has(b)) crossesBoxBoundary = true
    for (const b of nextBoxes) if (!curBoxes.has(b)) crossesBoxBoundary = true
    const boxGap = crossesBoxBoundary ? boxPadX * 2 + MIN_ARROW_TAIL + 6 : 0

    const gap = Math.max(baseColumnGap, MIN_ARROW_TAIL + Math.max(0, lanes - 1) * 4 + 12, boxGap)
    cursorX += colWidth + gap
  }

  const incomingLinks = new Map<string, RawLink[]>()
  for (const link of links) {
    const list = incomingLinks.get(link.to) ?? []
    list.push(link)
    incomingLinks.set(link.to, list)
  }

  // Place columns in topological layer order, aligning each node's anchor to its predecessor
  function linkStartAnchorY(source: CanvasNode, link: RawLink) {
    return link.input ? anchorY(source, 0, 1) : anchorY(source, link.fromPortIndex, link.fromPortTotal)
  }
  function linkEndOffsetY(target: CanvasNode, link: RawLink) {
    return link.input ? anchorOffset(target, link.toPortIndex, link.toPortTotal) : anchorOffset(target, 0, 1)
  }

  function placeColumn(column: CanvasNode[], extraGap = rowGap) {
    const colX = layerX.get(column[0].layer) ?? padding
    const colW = layerWidth.get(column[0].layer) ?? dataWidth
    for (const node of column) {
      node.x = colX + (colW - node.width) / 2
    }

    const targets = column.map((node, order) => {
      const inc = incomingLinks.get(node.key) ?? []
      let targetAnchor = 0
      let selfOffset = anchorOffset(node, 0, 1)
      if (inc.length === 1) {
        const primary = inc[0]
        const source = nodes.get(primary.from)!
        targetAnchor = linkStartAnchorY(source, primary)
        selfOffset = linkEndOffsetY(node, primary)
      } else if (inc.length > 1) {
        const sumAnchor = inc.reduce((sum, link) => sum + linkStartAnchorY(nodes.get(link.from)!, link), 0)
        targetAnchor = sumAnchor / inc.length
        selfOffset = anchorOffset(node, 0, 1)
      }
      return { node, order, stageGroup: expandedStageOf(node), targetY: targetAnchor - selfOffset }
    })

    targets.sort((a, b) => a.targetY - b.targetY || a.order - b.order)

    // Keep nodes of the same expanded collapsible stage contiguous within each column
    const groupMinY = new Map<string, number>()
    for (const t of targets) {
      if (t.stageGroup) {
        const prev = groupMinY.get(t.stageGroup)
        if (prev === undefined || t.targetY < prev) groupMinY.set(t.stageGroup, t.targetY)
      }
    }
    if (groupMinY.size > 0) {
      targets.sort((a, b) => {
        const ga = a.stageGroup ? groupMinY.get(a.stageGroup)! : a.targetY
        const gb = b.stageGroup ? groupMinY.get(b.stageGroup)! : b.targetY
        if (a.stageGroup && b.stageGroup && a.stageGroup === b.stageGroup) {
          return a.targetY - b.targetY || a.order - b.order
        }
        return ga - gb || a.targetY - b.targetY || a.order - b.order
      })
    }

    if (targets.length === 1) {
      targets[0].node.y = targets[0].targetY
    } else {
      let i = 0
      while (i < targets.length) {
        let j = i
        let clusterBottom = targets[i].targetY + targets[i].node.height
        while (j + 1 < targets.length) {
          const boundaryGap = targets[j].stageGroup !== targets[j + 1].stageGroup && (targets[j].stageGroup || targets[j + 1].stageGroup)
            ? Math.max(extraGap, boxPadTop + boxPadBottom + stageBoxGap)
            : extraGap
          if (targets[j + 1].targetY >= clusterBottom + boundaryGap) break
          j++
          clusterBottom = Math.max(clusterBottom, targets[j].targetY + targets[j].node.height)
        }
        if (i === j) {
          targets[i].node.y = targets[i].targetY
        } else {
          const cluster = targets.slice(i, j + 1)
          const placed: number[] = []
          let cursor = cluster[0].targetY
          for (let k = 0; k < cluster.length; k++) {
            const gapNeeded = k > 0 && cluster[k - 1].stageGroup !== cluster[k].stageGroup && (cluster[k - 1].stageGroup || cluster[k].stageGroup)
              ? Math.max(extraGap, boxPadTop + boxPadBottom + stageBoxGap)
              : extraGap
            const y = k === 0 ? cluster[k].targetY : Math.max(cluster[k].targetY, cursor - extraGap + gapNeeded)
            placed.push(y)
            cursor = y + cluster[k].node.height + extraGap
          }
          const meanDesired = cluster.reduce((sum, item) => sum + item.targetY + item.node.height / 2, 0) / cluster.length
          const meanPlaced = placed.reduce((sum, y, k) => sum + y + cluster[k].node.height / 2, 0) / cluster.length
          const shift = meanDesired - meanPlaced
          for (let k = 0; k < cluster.length; k++) {
            cluster[k].node.y = placed[k] + shift
          }
        }
        i = j + 1
      }
      for (let k = 1; k < targets.length; k++) {
        const gapNeeded = targets[k - 1].stageGroup !== targets[k].stageGroup && (targets[k - 1].stageGroup || targets[k].stageGroup)
          ? Math.max(extraGap, boxPadTop + boxPadBottom + stageBoxGap)
          : extraGap
        const minAllowed = targets[k - 1].node.y + targets[k - 1].node.height + gapNeeded
        if (targets[k].node.y < minAllowed) targets[k].node.y = minAllowed
      }
    }
  }

  for (const layer of orderedLayers) {
    placeColumn(columns.get(layer)!)
  }

  // Separate expanded stage boxes from each other and from upstream external backbone nodes
  const expandedStages = projection.stages.filter(s => s.collapsible && !activeCollapsed.has(s.id))
  function stageNodesOf(stageId: string) {
    return [...nodes.values()].filter(n => expandedStageOf(n) === stageId)
  }
  function stageRectOf(stageId: string) {
    const items = stageNodesOf(stageId)
    if (!items.length) return undefined
    const minX = Math.min(...items.map(n => n.x)) - boxPadX
    const maxX = Math.max(...items.map(n => n.x + n.width)) + boxPadX
    const minY = Math.min(...items.map(n => n.y)) - boxPadTop
    const maxY = Math.max(...items.map(n => n.y + n.height)) + boxPadBottom
    return {
      minX,
      maxX,
      minY,
      maxY,
      centerY: (minY + maxY) / 2,
      minLayer: Math.min(...items.map(n => n.layer)),
      maxLayer: Math.max(...items.map(n => n.layer)),
    }
  }

  if (expandedStages.length > 0) {
    // Pass A: keep expanded stage boxes disjoint from one another vertically if their X-spans overlap
    const sortedStages = [...expandedStages]
      .map(s => ({ stage: s, rect: stageRectOf(s.id) }))
      .filter((entry): entry is { stage: ProjectedStage; rect: NonNullable<ReturnType<typeof stageRectOf>> } => !!entry.rect)
      .sort((a, b) => a.rect.centerY - b.rect.centerY)

    for (let i = 0; i < sortedStages.length; i++) {
      for (let j = i + 1; j < sortedStages.length; j++) {
        const ra = stageRectOf(sortedStages[i].stage.id)!
        const rb = stageRectOf(sortedStages[j].stage.id)!
        const xOverlap = ra.minX < rb.maxX + stageBoxGap && rb.minX < ra.maxX + stageBoxGap
        if (!xOverlap) continue
        const requiredTop = ra.maxY + stageBoxGap
        if (rb.minY < requiredTop) {
          const delta = requiredTop - rb.minY
          const upperItems = stageNodesOf(sortedStages[i].stage.id)
          const lowerItems = stageNodesOf(sortedStages[j].stage.id)
          for (const n of upperItems) n.y -= delta / 2
          for (const n of lowerItems) n.y += delta / 2
        }
      }
    }

    // Pass B: separate non-box nodes (upstream backbone OR collapsed stage cards) from expanded stage boxes
    for (const stage of expandedStages) {
      const rect = stageRectOf(stage.id)
      if (!rect) continue
      const stageOpLayers = stageNodesOf(stage.id).filter(sn => sn.kind === 'operation').map(sn => sn.layer)
      const maxOpLayer = stageOpLayers.length ? Math.max(...stageOpLayers) : rect.maxLayer
      const stageInputs = new Set(stage.inputNodeIds)

      const blocking = [...nodes.values()].filter(n => {
        if (expandedStageOf(n)) return false
        if (n.kind !== 'stage' && n.layer > maxOpLayer && !stageInputs.has(n.id)) return false
        const xMargin = n.kind === 'stage' ? stageBoxGap : 0
        const xOverlap = n.x < rect.maxX + xMargin && rect.minX < n.x + n.width + xMargin
        const yOverlap = n.y < rect.maxY + stageBoxGap && rect.minY < n.y + n.height + stageBoxGap
        return xOverlap && yOverlap
      })
      if (!blocking.length) continue

      const aboveBlockers = blocking.filter(n => n.y + n.height / 2 <= rect.centerY)
      const belowBlockers = blocking.filter(n => n.y + n.height / 2 > rect.centerY)

      if (aboveBlockers.length) {
        const maxBlockBottom = Math.max(...aboveBlockers.map(n => n.y + n.height))
        const neededMinY = maxBlockBottom + stageBoxGap
        if (rect.minY < neededMinY) {
          const delta = neededMinY - rect.minY
          for (const n of stageNodesOf(stage.id)) n.y += delta
        }
      }
      const updatedRect = stageRectOf(stage.id)!
      for (const n of belowBlockers) {
        const neededY = updatedRect.maxY + stageBoxGap
        if (n.y < neededY) n.y = neededY
      }
    }

    // Re-center downstream external nodes (after expanded stages) on their shifted predecessors
    const shiftedMaxLayer = Math.max(
      ...expandedStages.flatMap(s => stageNodesOf(s.id).map(n => n.layer)),
      -1,
    )
    if (shiftedMaxLayer >= 0) {
      for (const layer of orderedLayers) {
        const col = columns.get(layer)!
        const hasOnlyExternal = col.every(n => !expandedStageOf(n))
        const allPredsAfterShift = col.some(n => (incomingLinks.get(n.key) ?? []).some(l => {
          const src = nodes.get(l.from)!
          return !!expandedStageOf(src) || src.layer >= shiftedMaxLayer
        }))
        if (hasOnlyExternal && allPredsAfterShift) {
          placeColumn(col)
        } else {
          // Enforce vertical non-overlap inside columns after stage shifts
          const sortedCol = [...col].sort((a, b) => a.y - b.y)
          for (let k = 1; k < sortedCol.length; k++) {
            const sa = expandedStageOf(sortedCol[k - 1])
            const sb = expandedStageOf(sortedCol[k])
            const gapNeeded = sa !== sb && (sa || sb)
              ? Math.max(rowGap, boxPadTop + boxPadBottom + stageBoxGap)
              : rowGap
            const minAllowed = sortedCol[k - 1].y + sortedCol[k - 1].height + gapNeeded
            if (sortedCol[k].y < minAllowed) sortedCol[k].y = minAllowed
          }
        }
      }
    }
  }

  const stageBoxes: CanvasStageBox[] = []
  for (const stage of expandedStages) {
    const rect = stageRectOf(stage.id)
    if (!rect) continue
    stageBoxes.push({
      id: stage.id,
      name: stage.name,
      color: stage.color,
      stepCount: stage.operationNodeIds.length,
      x: rect.minX,
      y: rect.minY,
      width: rect.maxX - rect.minX,
      height: rect.maxY - rect.minY,
      headerHeight: boxHeaderHeight,
    })
  }

  const allNodes = [...nodes.values()]

  // Pre-compute ordered adjacent lane indices per gap (sorted by target y)
  const adjOrderByGap = new Map<number, number[]>()
  links.forEach((link, idx) => {
    const source = nodes.get(link.from)!
    const target = nodes.get(link.to)!
    if (target.layer === source.layer + 1) {
      const list = adjOrderByGap.get(source.layer) ?? []
      list.push(idx)
      adjOrderByGap.set(source.layer, list)
    }
  })
  const adjLaneOfLink = new Map<number, number>()
  for (const [, list] of adjOrderByGap) {
    list.sort((a, b) => {
      const ta = nodes.get(links[a].to)!
      const tb = nodes.get(links[b].to)!
      return ta.y - tb.y || a - b
    })
    list.forEach((linkIdx, lane) => adjLaneOfLink.set(linkIdx, lane))
  }

  let topTrack = 0
  let bottomTrack = 0
  const skipOutLane = new Map<number, number>()
  const skipInLane = new Map<number, number>()

  const routed = links.map((link, index) => {
    const source = nodes.get(link.from)!
    const target = nodes.get(link.to)!
    const start = {
      x: source.x + source.width,
      y: linkStartAnchorY(source, link),
    }
    const end = {
      x: target.x,
      y: target.y + linkEndOffsetY(target, link),
    }

    let pts: Point[]

    if (target.layer === source.layer + 1) {
      const noIntermediate = allNodes.every(n =>
        n.key === source.key || n.key === target.key
        || n.x + n.width <= start.x || n.x >= end.x
        || n.y + n.height <= start.y - 2 || n.y >= start.y + 2)
      if (Math.abs(end.y - start.y) < 0.75 && noIntermediate) {
        pts = [start, { x: end.x, y: start.y }]
      } else {
        const lane = adjLaneOfLink.get(index) ?? 0
        const gapLeft = (layerX.get(source.layer) ?? source.x) + (layerWidth.get(source.layer) ?? source.width)
        const gapRight = layerX.get(target.layer) ?? end.x
        const minX = Math.max(start.x + 6, gapLeft + 4)
        const desiredXm = Math.min(gapRight - 4 - lane * 4, end.x - MIN_ARROW_TAIL - lane * 4)
        const xm = Math.max(minX, desiredXm)
        pts = dedupePoints([
          start,
          { x: xm, y: start.y },
          { x: xm, y: end.y },
          end,
        ])
      }
    } else {
      const startGapLeft = (layerX.get(source.layer) ?? source.x) + (layerWidth.get(source.layer) ?? source.width)
      const outIdx = skipOutLane.get(source.layer) ?? 0
      skipOutLane.set(source.layer, outIdx + 1)
      const xa = startGapLeft + 6 + outIdx * 4

      const endGapLayer = target.layer - 1
      const endGapLeft = (layerX.get(endGapLayer) ?? (target.x - baseColumnGap)) + (layerWidth.get(endGapLayer) ?? 0)
      const inIdx = skipInLane.get(endGapLayer) ?? 0
      skipInLane.set(endGapLayer, inIdx + 1)
      const xb = Math.max(endGapLeft + 4, end.x - MIN_ARROW_TAIL - inIdx * 4)

      const margin = 10
      const spanMinX = Math.min(xa, xb)
      const spanMaxX = Math.max(xa, xb)
      const obstacles: { y: number; height: number }[] = allNodes.filter(n =>
        n.key !== source.key && n.key !== target.key
        && n.x + n.width + margin >= spanMinX && n.x - margin <= spanMaxX)

      // Also avoid cutting across unrelated expanded stage boxes and their headers
      for (const box of stageBoxes) {
        if (source.stageId === box.id || target.stageId === box.id) continue
        if (box.x + box.width + margin >= spanMinX && box.x - margin <= spanMaxX) {
          obstacles.push({ y: box.y, height: box.height })
        }
      }

      let minObsY = Infinity
      let maxObsY = -Infinity
      for (const obs of obstacles) {
        if (obs.y - margin < minObsY) minObsY = obs.y - margin
        if (obs.y + obs.height + margin > maxObsY) maxObsY = obs.y + obs.height + margin
      }
      if (!obstacles.length) {
        const refY = (start.y + end.y) / 2
        minObsY = refY
        maxObsY = refY
      }

      const avgY = (start.y + end.y) / 2
      const topLane = minObsY - 8 - topTrack * 10
      const bottomLane = maxObsY + 8 + bottomTrack * 10
      const chooseTop = Math.abs(topLane - avgY) <= Math.abs(bottomLane - avgY)
      const yLane = chooseTop ? topLane : bottomLane
      if (chooseTop) topTrack++
      else bottomTrack++

      pts = dedupePoints([
        start,
        { x: xa, y: start.y },
        { x: xa, y: yLane },
        { x: xb, y: yLane },
        { x: xb, y: end.y },
        end,
      ])
    }

    return {
      id: 'edge:' + index,
      from: link.from,
      to: link.to,
      port: link.port,
      color: link.color,
      start,
      end,
      points: pts,
    }
  })

  // Normalize all coordinates into positive canvas space (including stage boxes)
  let minY = Math.min(...allNodes.map(n => n.y), ...stageBoxes.map(b => b.y))
  let maxY = Math.max(...allNodes.map(n => n.y + n.height), ...stageBoxes.map(b => b.y + b.height))
  for (const edge of routed) {
    for (const pt of edge.points) {
      if (pt.y < minY) minY = pt.y
      if (pt.y > maxY) maxY = pt.y
    }
  }
  const shiftY = padding - minY
  for (const node of allNodes) node.y += shiftY
  for (const box of stageBoxes) box.y += shiftY
  const edges: CanvasEdge[] = routed.map(edge => {
    const shiftedPts = edge.points.map(pt => ({ x: pt.x, y: pt.y + shiftY }))
    return {
      ...edge,
      start: { x: edge.start.x, y: edge.start.y + shiftY },
      end: { x: edge.end.x, y: edge.end.y + shiftY },
      points: shiftedPts,
      path: shiftedPts.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`).join(' '),
    }
  })

  const width = Math.ceil(Math.max(240, ...allNodes.map(node => node.x + node.width), ...stageBoxes.map(b => b.x + b.width)) + padding)
  const height = Math.ceil(Math.max(160, maxY - minY + padding * 2))
  return {
    nodes: allNodes,
    edges,
    stageBoxes,
    width,
    height,
    signature: JSON.stringify([
      projection.graph.map(operation => operation.id),
      [...activeCollapsed].sort(),
      edges.map(edge => [edge.from, edge.to, edge.port]),
    ]),
  }
}
