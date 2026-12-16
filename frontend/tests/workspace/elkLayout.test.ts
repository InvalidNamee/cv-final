import { expect, test } from 'vitest'
import { DEFAULT_SCREEN_SCALE_X, RIGHT_FACE_SCREEN_SCALE } from '../../src/workspace/pipeline/tensorSizing'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import {
  buildPlaceholderLayout,
  computeElkLayout,
  edgeHasArrowhead,
  operationBridge,
  MIN_ARROW_TAIL,
  type SceneEdge,
  type SceneNode,
  type GraphSceneLayout,
} from '../../src/workspace/pipeline/elkLayout'
import { segmentHitsRect } from '../fixtures/layout'

function mainPathNodes(layout: GraphSceneLayout, outputId: string): SceneNode[] {
  const incoming = new Map<string, SceneEdge[]>()
  for (const edge of layout.edges) incoming.set(edge.to, [...(incoming.get(edge.to) ?? []), edge])
  const path = (key: string): string[] => {
    const choices = incoming.get(key) ?? []
    if (!choices.length) return [key]
    return choices.map(edge => [...path(edge.from), key]).sort((a, b) => b.length - a.length)[0]
  }
  const byKey = new Map(layout.nodes.map(node => [node.key, node]))
  return path(`data:${outputId}`).map(key => byKey.get(key)!)
}

function assertOrthogonalNoCrossing(nodes: readonly SceneNode[], edges: readonly SceneEdge[]) {
  const byKey = new Map(nodes.map(n => [n.key, n]))
  for (const edge of edges) {
    expect(edge.points.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1]
      const b = edge.points[i]
      const orthogonal = Math.abs(a.x - b.x) < 0.6 || Math.abs(a.y - b.y) < 0.6
      expect(orthogonal).toBe(true)
      for (const node of nodes) {
        if (node.key === edge.from || node.key === edge.to) continue
        expect(segmentHitsRect(a, b, node)).toBe(false)
      }
    }
    const last = edge.points[edge.points.length - 1]
    const prev = edge.points[edge.points.length - 2]
    expect(Math.hypot(last.x - prev.x, last.y - prev.y)).toBeGreaterThanOrEqual(edgeHasArrowhead(edge) ? MIN_ARROW_TAIL : 14)
    expect(byKey.has(edge.from)).toBe(true)
    expect(byKey.has(edge.to)).toBe(true)
  }
}

test('仿射矩阵的分支转折避开选中的算子标签，两个产物都有完整箭头', async () => {
  const projection = projectPipeline(pipelineRegistry.resolve('geometric-normalize', 'opencv-wasm'))
  const layout = await computeElkLayout(projection)
  const op = layout.nodes.find(n => n.id === 'warp-image')!
  const edges = layout.edges.filter(e => e.from === op.key)
  expect(edges).toHaveLength(2)
  const branch = edges.find(e => e.to === 'data:transform')!
  const turn = branch.points.find(p => p.y !== branch.start.y)!
  expect((turn.x - op.x - op.width / 2) * DEFAULT_SCREEN_SCALE_X).toBeGreaterThan(38)
  for (const edge of edges) {
    const target = layout.nodes.find(n => n.key === edge.to)!
    const left = target.x + (target.width - target.metrics.boxWidth) / 2
    const faceLeft = left * DEFAULT_SCREEN_SCALE_X - target.metrics.boxDepth * RIGHT_FACE_SCREEN_SCALE / 2
    expect(edge.end.x * DEFAULT_SCREEN_SCALE_X).toBeLessThan(faceLeft)
  }
  assertOrthogonalNoCrossing(layout.nodes, layout.edges)
})

test('链式流程保持正交直连且无节点穿插', async () => {
  const plan = pipelineRegistry.resolve('color-space', 'opencv-wasm')
  const projection = projectPipeline(plan)
  const layout = await computeElkLayout(projection)
  expect(layout.isPlaceholder).toBe(false)
  assertOrthogonalNoCrossing(layout.nodes, layout.edges)
  expect(layout.edges.some(edge => edge.points.length === 2)).toBe(true)
  const centers = mainPathNodes(layout, projection.outputs[0].id).map(node => node.y + node.bodyCenterY)
  expect(Math.max(...centers) - Math.min(...centers)).toBe(0)
  const operation = layout.nodes.find(node => node.kind === 'operation')!
  const image = layout.nodes.find(node => node.kind === 'data')!
  expect(operation.width).toBeLessThan(image.width / 2)
  const before = layout.edges.find(edge => edge.to === operation.key)!
  const after = layout.edges.find(edge => edge.from === operation.key && edge.to === `data:${projection.outputs[0].id}`)!
  expect(before.end.x - before.start.x).toBeLessThanOrEqual(72)
  expect(after.end.x - after.start.x).toBeLessThanOrEqual(100)
  const [bridgeStart, bridgeEnd] = operationBridge(operation)
  expect(Math.abs(before.end.x - bridgeStart.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(before.end.y - bridgeStart.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(after.start.x - bridgeEnd.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(after.start.y - bridgeEnd.y)).toBeLessThanOrEqual(1)
  expect(before.color).toBe(after.color)
  expect(edgeHasArrowhead(before)).toBe(false)
  expect(edgeHasArrowhead(after)).toBe(true)
  for (const output of layout.edges.filter(edge => edge.from === operation.key)) {
    expect(Math.abs(output.start.y - bridgeEnd.y)).toBeLessThanOrEqual(1)
    expect(edgeHasArrowhead(output)).toBe(true)
  }
})

test('ResNet-18 展开残差块生成正交跳跃绕行，全折叠显著压缩宽度', async () => {
  const plan = pipelineRegistry.resolve('resnet18', 'python-backend')
  const projection = projectPipeline(plan)
  const partialCollapsed = new Set(projection.stages.filter(s => s.id !== 'resnet-l2-b0').map(s => s.id))
  const allCollapsed = new Set(projection.stages.map(s => s.id))

  const expandedLayout = await computeElkLayout(projection, partialCollapsed)
  const compressedLayout = await computeElkLayout(projection, allCollapsed)

  expect(compressedLayout.width).toBeLessThan(expandedLayout.width)
  for (const layout of [expandedLayout, compressedLayout]) {
    const centers = mainPathNodes(layout, projection.outputs[0].id).map(node => node.y + node.bodyCenterY)
    expect(Math.max(...centers) - Math.min(...centers)).toBe(0)
  }
  assertOrthogonalNoCrossing(expandedLayout.nodes, expandedLayout.edges)
  assertOrthogonalNoCrossing(compressedLayout.nodes, compressedLayout.edges)

  const addOp = expandedLayout.nodes.find(n => n.id === 'l2-b0-add')!
  expect(addOp.metrics.style.geometryKind).toBe('op-sphere')
  const incomingToAdd = expandedLayout.edges.filter(e => e.to === addOp.key)
  expect(incomingToAdd).toHaveLength(2)
  const [addStart, addEnd] = operationBridge(addOp)
  expect(incomingToAdd.every(edge => Math.abs(edge.end.y - addStart.y) <= 1 && !edgeHasArrowhead(edge))).toBe(true)
  const outgoingFromAdd = expandedLayout.edges.filter(edge => edge.from === addOp.key)
  expect(outgoingFromAdd.every(edge => Math.abs(edge.start.y - addEnd.y) <= 1 && edgeHasArrowhead(edge))).toBe(true)
})

test('GoogLeNet Inception 四并行分支扇出并正交汇入 Concat，展开后不误连独立支路', async () => {
  const plan = pipelineRegistry.resolve('googlenet', 'python-backend')
  const projection = projectPipeline(plan)
  const keep4aExpanded = new Set(projection.stages.filter(s => s.id !== 'inception-4a').map(s => s.id))

  const layout = await computeElkLayout(projection, keep4aExpanded)
  assertOrthogonalNoCrossing(layout.nodes, layout.edges)
  const centers = mainPathNodes(layout, projection.outputs[0].id).map(node => node.y + node.bodyCenterY)
  expect(Math.max(...centers) - Math.min(...centers)).toBe(0)
  const concatNode = layout.nodes.find(n => n.id === 'inc-4a-concat')!
  expect(concatNode.metrics.style.role).toBe('concat')
  const branchesIntoConcat = layout.edges.filter(e => e.to === concatNode.key)
  expect(branchesIntoConcat).toHaveLength(4)
  const [concatStart] = operationBridge(concatNode)
  expect(branchesIntoConcat.every(edge => Math.abs(edge.end.y - concatStart.y) <= 1 && !edgeHasArrowhead(edge))).toBe(true)
})

test('Canny 与 Gabor 折叠阶段保持最终输出独立且跨边界正交重连', async () => {
  const cannyProj = projectPipeline(pipelineRegistry.resolve('canny', 'opencv-wasm'))
  const cannyExpanded = await computeElkLayout(cannyProj)
  const cannyMainCenters = mainPathNodes(cannyExpanded, cannyProj.outputs[0].id).map(node => node.y + node.bodyCenterY)
  expect(Math.max(...cannyMainCenters) - Math.min(...cannyMainCenters)).toBe(0)
  const sobel = cannyExpanded.nodes.find(node => node.id === 'sobel-gradient')!
  const [sobelStart, sobelEnd] = operationBridge(sobel)
  const sobelInputs = cannyExpanded.edges.filter(edge => edge.to === sobel.key)
  const sobelOutputs = cannyExpanded.edges.filter(edge => edge.from === sobel.key)
  expect(sobelInputs).toHaveLength(1)
  expect(sobelOutputs).toHaveLength(2)
  expect(sobelInputs.every(edge => Math.abs(edge.end.y - sobelStart.y) <= 1 && !edgeHasArrowhead(edge))).toBe(true)
  expect(sobelOutputs.every(edge => Math.abs(edge.start.y - sobelEnd.y) <= 1 && edgeHasArrowhead(edge))).toBe(true)
  const placeholder = buildPlaceholderLayout(cannyProj)
  const placeholderCenters = mainPathNodes(placeholder, cannyProj.outputs[0].id).map(node => node.y + node.bodyCenterY)
  expect(Math.max(...placeholderCenters) - Math.min(...placeholderCenters)).toBeLessThanOrEqual(2)
  const foldedCanny = await computeElkLayout(cannyProj, new Set(['canny']))
  expect(foldedCanny.nodes.some(n => n.id === 'edges')).toBe(true)
  expect(foldedCanny.nodes.some(n => n.id === 'thinned')).toBe(false)
  expect(foldedCanny.nodes.some(n => n.id === 'canny' && n.kind === 'stage')).toBe(true)
  assertOrthogonalNoCrossing(foldedCanny.nodes, foldedCanny.edges)

  const gaborProj = projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm'))
  const foldedGabor = await computeElkLayout(gaborProj, new Set(gaborProj.stages.map(s => s.id)))
  expect(foldedGabor.nodes.some(n => n.kind === 'stage')).toBe(true)
  assertOrthogonalNoCrossing(foldedGabor.nodes, foldedGabor.edges)
})

test('VGG、MobileNetV3 与 ViT 的主路径水平，正交路由不穿过其他节点', async () => {
  for (const id of ['vgg16', 'mobilenet_v3_large', 'vit_b_16']) {
    const projection = projectPipeline(pipelineRegistry.resolve(id, 'python-backend'))
    const collapsed = new Set(projection.stages.filter(stage => stage.defaultCollapsed).map(stage => stage.id))
    const layout = await computeElkLayout(projection, collapsed)
    const centers = mainPathNodes(layout, projection.outputs[0].id).map(node => node.y + node.bodyCenterY)
    expect(Math.max(...centers) - Math.min(...centers), id).toBe(0)
    assertOrthogonalNoCrossing(layout.nodes, layout.edges)
  }
})

type Box = { x: number; y: number; width: number; height: number }
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const inside = (inner: Box, outer: Box) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width
  && inner.y + inner.height <= outer.y + outer.height

function assertStageBoxesClean(layout: GraphSceneLayout, label: string) {
  const boxes = layout.stageBoxes
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect(overlaps(boxes[i], boxes[j]), `${label}: ${boxes[i].id} 与 ${boxes[j].id} 重叠`).toBe(false)
    }
  }
  for (const box of boxes) {
    const members = layout.nodes.filter(node => node.stageId === box.id && node.kind !== 'stage')
    expect(members.length, `${label}: ${box.id} 无成员`).toBeGreaterThan(0)
    for (const node of members) {
      expect(inside(node, box), `${label}: ${node.key} 不在 ${box.id} 内`).toBe(true)
      // 标题栏不压住内部节点
      expect(node.y, `${label}: ${node.key} 压住标题栏`).toBeGreaterThanOrEqual(box.y + box.headerHeight)
    }
    // 箭头末段（箭头尖所在区域）不被模块框边线截断
    for (const edge of layout.edges.filter(edgeHasArrowhead)) {
      const tip = edge.points[edge.points.length - 1]
      const tailStart = tip.x - MIN_ARROW_TAIL
      for (const borderX of [box.x, box.x + box.width]) {
        const crosses = borderX > tailStart && borderX < tip.x && tip.y > box.y && tip.y < box.y + box.height
        expect(crosses, `${label}: ${edge.id} 的箭头被 ${box.id} 边线截断`).toBe(false)
      }
    }
    for (const node of layout.nodes) {
      if (node.stageId === box.id) continue
      expect(overlaps(node, box), `${label}: ${node.key} 落入 ${box.id}`).toBe(false)
    }
  }
}

test('各网络与传统流程在全部展开、部分展开、默认折叠下模块框互不重叠且完整包住成员', async () => {
  for (const [id, backend] of [
    ['resnet18', 'python-backend'], ['googlenet', 'python-backend'], ['mobilenet_v3_large', 'python-backend'],
    ['vit_b_16', 'python-backend'], ['vgg16', 'python-backend'], ['canny', 'opencv-wasm'], ['gabor-bank', 'opencv-wasm'],
  ] as const) {
    const projection = projectPipeline(pipelineRegistry.resolve(id, backend))
    const ids = projection.stages.map(stage => stage.id)
    const cases: Record<string, ReadonlySet<string>> = {
      全部展开: new Set(),
      部分展开: new Set(ids.filter((_, index) => index % 3 !== 0)),
      默认折叠: new Set(projection.stages.filter(stage => stage.defaultCollapsed).map(stage => stage.id)),
    }
    for (const [label, collapsed] of Object.entries(cases)) {
      const layout = await computeElkLayout(projection, collapsed)
      assertStageBoxesClean(layout, `${id}/${label}`)
      assertOrthogonalNoCrossing(layout.nodes, layout.edges)
    }
  }
})

test('主干直连与算子桥接保持严格零阶梯水平直线（含 MobileNetV3 Stem 出口）', async () => {
  for (const [id, backend] of [
    ['mobilenet_v3_large', 'python-backend'], ['resnet18', 'python-backend'],
    ['googlenet', 'python-backend'], ['vit_b_16', 'python-backend'],
    ['canny', 'opencv-wasm'], ['gabor-bank', 'opencv-wasm'],
  ] as const) {
    const projection = projectPipeline(pipelineRegistry.resolve(id, backend))
    const defaultCollapsed = new Set(projection.stages.filter(stage => stage.defaultCollapsed).map(stage => stage.id))
    for (const [caseName, collapsed] of [['全部展开', new Set<string>()], ['默认折叠', defaultCollapsed]] as const) {
      const layout = await computeElkLayout(projection, collapsed)
      const mainNodes = mainPathNodes(layout, projection.outputs[0].id)
      const byKey = new Map(layout.nodes.map(n => [n.key, n]))
      for (let i = 0; i < mainNodes.length - 1; i++) {
        const fromNode = mainNodes[i]
        const toNode = mainNodes[i + 1]
        const direct = layout.edges.filter(e => e.from === fromNode.key && e.to === toNode.key)
        expect(direct.length, `${id}/${caseName}:${fromNode.key}->${toNode.key}`).toBeGreaterThanOrEqual(1)
        const flat = direct.filter(e => e.points.length === 2 && e.start.y === e.end.y)
        expect(flat.length, `${id}/${caseName}:${fromNode.key}->${toNode.key}`).toBeGreaterThanOrEqual(1)
        if (direct.length === 1) expect(flat).toHaveLength(1)
        for (const edge of flat) {
          if (fromNode.kind === 'operation') expect(edge.start.y).toBe(operationBridge(byKey.get(fromNode.key)!)[1].y)
          if (toNode.kind === 'operation') expect(edge.end.y).toBe(operationBridge(byKey.get(toNode.key)!)[0].y)
        }
      }
      for (const edge of layout.edges) {
        for (let i = 1; i < edge.points.length; i++) {
          const dy = Math.abs(edge.points[i].y - edge.points[i - 1].y)
          if (dy > 0) expect(dy, `${id}/${caseName}:${edge.id}`).toBeGreaterThan(4)
        }
      }
    }
  }
}, 15000)
