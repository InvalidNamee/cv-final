import {
  buildSvgPath,
  type GraphSceneLayout,
  type Point,
  type SceneEdge,
  type SceneNode,
  type SceneStageBox,
} from './elkLayout'

export const TRANSITION_DURATION_MS = 280

export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  return 1 - (1 - clamped) ** 3
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) }
}

function samplePolyline(points: readonly Point[], count: number): Point[] {
  if (count <= 0 || points.length === 0) return []
  if (points.length === 1) return Array.from({ length: count }, () => points[0])
  if (count === 1) return [points[0]]
  const result: Point[] = []
  const maxSrc = points.length - 1
  for (let i = 0; i < count; i++) {
    const pos = (i / (count - 1)) * maxSrc
    const lo = Math.floor(pos)
    const hi = Math.min(maxSrc, lo + 1)
    result.push(lerpPoint(points[lo], points[hi], pos - lo))
  }
  return result
}

function rectCenter(rect: { x: number; y: number; width: number; height: number }): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

function stageOriginRect(
  node: SceneNode,
  stageCards: ReadonlyMap<string, SceneNode>,
  stageBoxes: ReadonlyMap<string, SceneStageBox>,
): { x: number; y: number } {
  if (node.stageId) {
    const card = stageCards.get(node.stageId)
    if (card) {
      const c = rectCenter(card)
      return { x: c.x - node.width / 2, y: c.y - node.height / 2 }
    }
  }
  if (node.kind === 'stage') {
    const box = stageBoxes.get(node.id)
    if (box) {
      const c = rectCenter(box)
      return { x: c.x - node.width / 2, y: c.y - node.height / 2 }
    }
  }
  return { x: node.x, y: node.y }
}

export function interpolateLayout(
  from: GraphSceneLayout,
  to: GraphSceneLayout,
  rawProgress: number,
): GraphSceneLayout {
  if (rawProgress >= 1) return to
  const t = easeOutCubic(rawProgress)

  const fromNodes = new Map(from.nodes.map(n => [n.key, n]))
  const toNodes = new Map(to.nodes.map(n => [n.key, n]))
  const fromStageCards = new Map(from.nodes.filter(n => n.kind === 'stage').map(n => [n.id, n]))
  const toStageCards = new Map(to.nodes.filter(n => n.kind === 'stage').map(n => [n.id, n]))
  const fromBoxes = new Map(from.stageBoxes.map(b => [b.id, b]))
  const toBoxes = new Map(to.stageBoxes.map(b => [b.id, b]))
  const fromEdges = new Map(from.edges.map(e => [e.id, e]))

  const nodes: SceneNode[] = []
  for (const next of to.nodes) {
    const prev = fromNodes.get(next.key)
    if (prev) {
      nodes.push({
        ...next,
        x: lerp(prev.x, next.x, t),
        y: lerp(prev.y, next.y, t),
        width: lerp(prev.width, next.width, t),
        height: lerp(prev.height, next.height, t),
        bodyCenterY: lerp(prev.bodyCenterY, next.bodyCenterY, t),
        opacity: lerp(prev.opacity ?? 1, 1, t),
        exiting: false,
      })
    } else {
      const origin = stageOriginRect(next, fromStageCards, fromBoxes)
      nodes.push({
        ...next,
        x: lerp(origin.x, next.x, t),
        y: lerp(origin.y, next.y, t),
        opacity: t,
        exiting: false,
      })
    }
  }

  for (const prev of from.nodes) {
    if (toNodes.has(prev.key) || (prev.opacity ?? 1) <= 0.01) continue
    const target = stageOriginRect(prev, toStageCards, toBoxes)
    nodes.push({
      ...prev,
      x: lerp(prev.x, target.x, t),
      y: lerp(prev.y, target.y, t),
      opacity: lerp(prev.opacity ?? 1, 0, t),
      exiting: true,
    })
  }

  const stageBoxes: SceneStageBox[] = []
  for (const next of to.stageBoxes) {
    const prev = fromBoxes.get(next.id)
    if (prev) {
      stageBoxes.push({
        ...next,
        x: lerp(prev.x, next.x, t),
        y: lerp(prev.y, next.y, t),
        width: lerp(prev.width, next.width, t),
        height: lerp(prev.height, next.height, t),
        opacity: lerp(prev.opacity ?? 1, 1, t),
        exiting: false,
      })
    } else {
      const card = fromStageCards.get(next.id)
      const origin = card ?? next
      stageBoxes.push({
        ...next,
        x: lerp(origin.x, next.x, t),
        y: lerp(origin.y, next.y, t),
        width: lerp(origin.width, next.width, t),
        height: lerp(origin.height, next.height, t),
        opacity: t,
        exiting: false,
      })
    }
  }

  for (const prev of from.stageBoxes) {
    if (toBoxes.has(prev.id) || (prev.opacity ?? 1) <= 0.01) continue
    const card = toStageCards.get(prev.id)
    const target = card ?? prev
    stageBoxes.push({
      ...prev,
      x: lerp(prev.x, target.x, t),
      y: lerp(prev.y, target.y, t),
      width: lerp(prev.width, target.width, t),
      height: lerp(prev.height, target.height, t),
      opacity: lerp(prev.opacity ?? 1, 0, t),
      exiting: true,
    })
  }

  function endpointOrigin(key: string, fallback: Point): Point {
    const prevNode = fromNodes.get(key)
    if (prevNode) return { x: prevNode.x + prevNode.width / 2, y: prevNode.y + prevNode.bodyCenterY }
    const nextNode = toNodes.get(key)
    if (nextNode?.stageId) {
      const card = fromStageCards.get(nextNode.stageId)
      if (card) return { x: card.x + card.width / 2, y: card.y + card.bodyCenterY }
    }
    if (nextNode?.kind === 'stage') {
      const box = fromBoxes.get(nextNode.id)
      if (box) return rectCenter(box)
    }
    return fallback
  }

  const edges: SceneEdge[] = to.edges.map(edge => {
    const prevEdge = fromEdges.get(edge.id)
    let points: Point[]
    if (prevEdge && prevEdge.points.length >= 2) {
      const resampled = samplePolyline(prevEdge.points, edge.points.length)
      points = edge.points.map((pt, idx) => lerpPoint(resampled[idx], pt, t))
    } else {
      const oStart = endpointOrigin(edge.from, edge.start)
      const oEnd = endpointOrigin(edge.to, edge.end)
      const maxIdx = Math.max(1, edge.points.length - 1)
      points = edge.points.map((pt, idx) => {
        const originPt = lerpPoint(oStart, oEnd, idx / maxIdx)
        return lerpPoint(originPt, pt, t)
      })
    }
    return {
      ...edge,
      start: points[0] ?? edge.start,
      end: points[points.length - 1] ?? edge.end,
      points,
      path: buildSvgPath(points),
    }
  })

  return {
    signature: to.signature,
    // 过渡期保持包围尺寸不变，避免每帧触发画布重建和外层 DOM 重排。
    width: Math.max(240, Math.max(from.width, to.width)),
    height: Math.max(180, Math.max(from.height, to.height)),
    nodes,
    stageBoxes,
    edges,
    isPlaceholder: to.isPlaceholder,
  }
}
