import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import type { DataNode } from '../../src/core/schema/pipeline'
import { layoutPipeline, type CanvasNode, type Point } from '../../src/workspace/pipeline/pipelineCanvas'
import { operationIcon, pipelineIcon } from '../../src/workspace/pipeline/pipelineIcons'

const ALL_ALGORITHMS = [...new Set([...pipelineRegistry.categories.values()].flatMap(category => category.algorithmIds))]

function segmentHitsNodeInterior(a: Point, b: Point, node: CanvasNode): boolean {
  const minX = node.x
  const maxX = node.x + node.width
  const minY = node.y
  const maxY = node.y + node.height
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [p, q] of [[-dx, a.x - minX], [dx, maxX - a.x], [-dy, a.y - minY], [dy, maxY - a.y]]) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false
    } else {
      const r = q / p
      if (p < 0) {
        if (r > t1) return false
        if (r > t0) t0 = r
      } else {
        if (r < t0) return false
        if (r < t1) t1 = r
      }
    }
  }
  return t0 <= t1
}

test.each(ALL_ALGORITHMS)('%s 满足严格水平/竖直正交连线、零非端点穿越及水平主轴紧凑布局', id => {
  const plan = pipelineRegistry.resolve(id, 'opencv-wasm')
  const projection = projectPipeline(plan)
  const canvas = layoutPipeline(projection)
  const expected = projection.graph.flatMap(op => [
    ...op.inputs.map(input => [`data:${input.data.id}`, `operation:${op.id}`, input.port]),
    ...op.outputs.map(output => [`operation:${op.id}`, `data:${output.data.id}`, output.port]),
  ])
  expect(canvas.edges.map(edge => [edge.from, edge.to, edge.port])).toEqual(expected)
  expect(new Set(canvas.nodes.map(node => node.key)).size).toBe(canvas.nodes.length)
  expect(canvas.nodes.filter(node => node.id === 'original')).toHaveLength(1)

  for (const node of canvas.nodes) {
    expect(node.width).toBeLessThanOrEqual(106)
    if (node.kind === 'data') expect(node.height).toBeGreaterThanOrEqual(130)
    else expect(node.width).toBeLessThanOrEqual(76)
    const sameColumn = canvas.nodes.filter(other => other.key !== node.key && other.layer === node.layer)
    for (const other of sameColumn) expect(node.y + node.height <= other.y || other.y + other.height <= node.y).toBe(true)
  }

  // Columns stay horizontally oriented rather than drifting diagonally upward
  const layers = [...new Set(canvas.nodes.map(node => node.layer))].sort((a, b) => a - b)
  const firstLayer = canvas.nodes.filter(node => node.layer === layers[0])
  const lastLayer = canvas.nodes.filter(node => node.layer === layers[layers.length - 1])
  const avgY = (items: CanvasNode[]) => items.reduce((s, n) => s + n.y + n.height / 2, 0) / items.length
  expect(Math.abs(avgY(lastLayer) - avgY(firstLayer))).toBeLessThanOrEqual(120)

  for (const edge of canvas.edges) {
    const source = canvas.nodes.find(node => node.key === edge.from)!
    const target = canvas.nodes.find(node => node.key === edge.to)!
    expect(target.layer).toBeGreaterThan(source.layer)
    expect(edge.start.x).toBe(source.x + source.width)
    expect(edge.end.x).toBe(target.x)
    expect(edge.start.y).toBeGreaterThan(source.y)
    expect(edge.end.y).toBeLessThan(target.y + target.height)
    expect(edge.points.length).toBeGreaterThanOrEqual(2)

    // Adjacent edges: <= 2 right angles (<= 4 points); straight 2-point line when start.y === end.y
    if (target.layer === source.layer + 1) {
      expect(edge.points.length).toBeLessThanOrEqual(4)
      if (Math.abs(edge.start.y - edge.end.y) < 0.75) {
        expect(edge.points).toHaveLength(2)
      }
    }
    // Final arrow segment is horizontal and >= 14px
    const lastA = edge.points[edge.points.length - 2]
    const lastB = edge.points[edge.points.length - 1]
    expect(Math.abs(lastB.y - lastA.y)).toBeLessThan(1e-4)
    expect(lastB.x - lastA.x).toBeGreaterThanOrEqual(14 - 1e-4)

    // Every segment strictly horizontal (dy === 0) or vertical (dx === 0)
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i]
      const b = edge.points[i + 1]
      const isVertical = Math.abs(b.x - a.x) < 1e-4
      const isHorizontal = Math.abs(b.y - a.y) < 1e-4
      expect(isVertical || isHorizontal, `${id} edge ${edge.port} seg ${i}`).toBe(true)

      for (const node of canvas.nodes) {
        if (node.key === edge.from || node.key === edge.to) continue
        expect(segmentHitsNodeInterior(a, b, node), `${id} edge ${edge.from}->${edge.to} hits ${node.key}`).toBe(false)
      }
    }
  }
  expect(layoutPipeline(projection)).toEqual(canvas)
})

test('链式节点原图 → 灰度化 → 灰度图严格水平直连（无多余直角弯）', () => {
  for (const id of ['harris', 'canny', 'gabor-bank', 'feature-fusion']) {
    const canvas = layoutPipeline(projectPipeline(pipelineRegistry.resolve(id, 'opencv-wasm')))
    const toGray = canvas.edges.find(edge => edge.from === 'data:original' && edge.to === 'operation:to-gray')!
    const fromGray = canvas.edges.find(edge => edge.from === 'operation:to-gray' && edge.to === 'data:gray')!
    expect(toGray.points).toHaveLength(2)
    expect(fromGray.points).toHaveLength(2)
    expect(toGray.start.y).toBeCloseTo(toGray.end.y, 4)
    expect(fromGray.start.y).toBeCloseTo(fromGray.end.y, 4)
  }
})

test('Gabor 四方向来自同一个灰度节点并在能量节点汇合', () => {
  const canvas = layoutPipeline(projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm')))
  expect(canvas.edges.filter(edge => edge.from === 'data:gray')).toHaveLength(4)
  expect(canvas.edges.filter(edge => edge.to === 'operation:gabor-energy')).toHaveLength(4)
  expect(canvas.edges.some(edge => edge.from === 'data:response-0' && edge.to === 'data:response-1')).toBe(false)
})

test.each([
  [{ type: 'kernel', layout: 'weights' }, 'conv'],
  [{ type: 'series', layout: 'frequency' }, 'hist'],
  [{ type: 'series', layout: 'bow-histogram' }, 'hist'],
  [{ type: 'series', layout: 'cumulative' }, 'curve'],
  [{ type: 'keypoints' }, 'points'],
  [{ type: 'descriptor' }, 'grid'],
  [{ type: 'matrix', layout: 'visual-word-assignments' }, 'labels'],
  [{ type: 'unknown' }, 'data'],
] as const)('语义图标映射 %j', (schema, expected) => {
  const node: DataNode = { id: 'arbitrary', label: '任意中文名称不参与匹配', schema, renderers: [] }
  expect(pipelineIcon(node)).toBe(expected)
})

test('操作语义图标按算子职责准确分类', () => {
  expect(operationIcon('grayscale', 'color', '灰度化')).toBe('gray')
  expect(operationIcon('gaussian-blur', 'preprocess', '高斯平滑')).toBe('blur')
  expect(operationIcon('sobel-gradient', 'edges', '梯度计算')).toBe('gradient')
  expect(operationIcon('hysteresis', 'edges', '滞后阈值')).toBe('threshold')
  expect(operationIcon('harris-select', 'features', 'Harris 角点')).toBe('corner')
  expect(operationIcon('gabor-energy', 'texture', 'Gabor 能量')).toBe('texture')
  expect(operationIcon('kmeans-fit', 'clustering', 'K-Means 聚类')).toBe('histogram')
  expect(operationIcon('concat', 'fusion', '特征拼接')).toBe('fusion')
  expect(operationIcon('custom-step', 'other', '自定义处理')).toBe('op')
})

test('受控图标覆盖可用，未知覆盖退回实际类型', () => {
  const node: DataNode = { id: 'item', label: 'item', schema: { type: 'custom' }, renderers: [
    { rendererId: 'custom', source: 'actual', options: { summaryIcon: 'hist' } },
  ] }
  expect(pipelineIcon(node)).toBe('hist')
  expect(pipelineIcon({ ...node, renderers: [{ ...node.renderers[0], options: { summaryIcon: 'remote-image' } }] })).toBe('data')
})

function assertOrthogonalAndNonColliding(canvas: ReturnType<typeof layoutPipeline>) {
  // No overlapping nodes in same column
  for (const node of canvas.nodes) {
    const sameColumn = canvas.nodes.filter(other => other.key !== node.key && other.layer === node.layer)
    for (const other of sameColumn) {
      expect(node.y + node.height <= other.y || other.y + other.height <= node.y).toBe(true)
    }
  }
  // No overlapping expanded stage boxes
  for (let i = 0; i < canvas.stageBoxes.length; i++) {
    for (let j = i + 1; j < canvas.stageBoxes.length; j++) {
      const a = canvas.stageBoxes[i]
      const b = canvas.stageBoxes[j]
      const disjoint = a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
      expect(disjoint, `stageBoxes ${a.id} and ${b.id} overlap`).toBe(true)
    }
    // No collapsed stage card overlaps any expanded stageBox
    const box = canvas.stageBoxes[i]
    for (const card of canvas.nodes.filter(n => n.kind === 'stage')) {
      const disjoint = card.x + card.width <= box.x || box.x + box.width <= card.x || card.y + card.height <= box.y || box.y + box.height <= card.y
      expect(disjoint, `stage card ${card.id} overlaps stageBox ${box.id}`).toBe(true)
    }
  }
  // Every visible non-input node has at least one incident edge (no orphan nodes left behind when folding)
  for (const node of canvas.nodes) {
    const incident = canvas.edges.filter(e => e.from === node.key || e.to === node.key)
    expect(incident.length, `orphan node ${node.key}`).toBeGreaterThan(0)
  }
  // Edges strictly orthogonal, tail >= 14px, no non-endpoint hits
  for (const edge of canvas.edges) {
    const source = canvas.nodes.find(node => node.key === edge.from)!
    const target = canvas.nodes.find(node => node.key === edge.to)!
    expect(target.layer).toBeGreaterThan(source.layer)
    expect(edge.points.length).toBeGreaterThanOrEqual(2)
    const lastA = edge.points[edge.points.length - 2]
    const lastB = edge.points[edge.points.length - 1]
    expect(Math.abs(lastB.y - lastA.y)).toBeLessThan(1e-4)
    expect(lastB.x - lastA.x).toBeGreaterThanOrEqual(14 - 1e-4)
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = edge.points[i]
      const b = edge.points[i + 1]
      expect(Math.abs(b.x - a.x) < 1e-4 || Math.abs(b.y - a.y) < 1e-4).toBe(true)
      for (const node of canvas.nodes) {
        if (node.key === edge.from || node.key === edge.to) continue
        expect(segmentHitsNodeInterior(a, b, node), `edge ${edge.from}->${edge.to} seg ${i} ${JSON.stringify([a, b])} hits ${node.key} ${JSON.stringify({ x: node.x, y: node.y, w: node.width, h: node.height })}`).toBe(false)
      }
    }
  }
}

test.each([
  ['canny', 'edges'],
  ['gabor-bank', 'energy'],
  ['feature-fusion', 'fused'],
  ['histogram-equalization', 'equalized'],
] as const)('%s 全折叠、默认折叠与部分折叠态满足正交路由与模块外置最终输出约束', (id, finalOutputId) => {
  const projection = projectPipeline(pipelineRegistry.resolve(id, 'opencv-wasm'))
  const collapsibleIds = projection.stages.filter(s => s.collapsible).map(s => s.id)
  expect(collapsibleIds.length).toBeGreaterThan(0)

  const expanded = layoutPipeline(projection, new Set())
  assertOrthogonalAndNonColliding(expanded)
  expect(expanded.stageBoxes.map(b => b.id)).toEqual(collapsibleIds)

  const defaultSet = new Set(projection.stages.filter(s => s.defaultCollapsed).map(s => s.id))
  const defaultLayout = layoutPipeline(projection, defaultSet)
  assertOrthogonalAndNonColliding(defaultLayout)

  const allCollapsed = layoutPipeline(projection, new Set(collapsibleIds))
  assertOrthogonalAndNonColliding(allCollapsed)
  expect(allCollapsed.stageBoxes).toHaveLength(0)
  expect(allCollapsed.width).toBeLessThan(expanded.width)
  expect(allCollapsed.nodes.some(n => n.kind === 'data' && n.id === finalOutputId)).toBe(true)
  for (const stageId of collapsibleIds) {
    expect(allCollapsed.nodes.some(n => n.kind === 'stage' && n.id === stageId)).toBe(true)
  }

  // 部分折叠态
  const partialLayout = layoutPipeline(projection, new Set([collapsibleIds[0]]))
  assertOrthogonalAndNonColliding(partialLayout)
  expect(partialLayout.nodes.some(n => n.kind === 'stage' && n.id === collapsibleIds[0])).toBe(true)
  expect(partialLayout.nodes.some(n => n.kind === 'data' && n.id === finalOutputId)).toBe(true)
})

test('Gabor 展开态上游灰度链不落入滤波组分组框', () => {
  const projection = projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm'))
  const expanded = layoutPipeline(projection, new Set())
  const box = expanded.stageBoxes.find(b => b.id === 'gabor-filter-bank')!
  for (const id of ['original', 'to-gray', 'gray']) {
    const node = expanded.nodes.find(n => n.id === id)!
    const disjoint = node.x + node.width <= box.x || box.x + box.width <= node.x
      || node.y + node.height <= box.y || box.y + box.height <= node.y
    expect(disjoint).toBe(true)
  }
})
