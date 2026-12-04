import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import type { DataNode } from '../../src/core/schema/pipeline'
import { fitPipeline, layoutPipeline, zoomPipeline } from '../../src/workspace/pipelineCanvas'
import { pipelineIcon } from '../../src/workspace/pipelineIcons'

test.each(['canny', 'gabor-bank', 'feature-fusion', 'color-space'])('%s 只绘制实际具名依赖且共享输入只有一个节点', id => {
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
  for (const edge of canvas.edges) {
    const source = canvas.nodes.find(node => node.key === edge.from)!
    const target = canvas.nodes.find(node => node.key === edge.to)!
    expect(target.layer).toBeGreaterThan(source.layer)
    expect(edge.start.x).toBe(source.x + source.width)
    expect(edge.end.x).toBe(target.x)
    expect(edge.start.y).toBeGreaterThan(source.y)
    expect(edge.end.y).toBeLessThan(target.y + target.height)
  }
  for (const node of canvas.nodes) {
    const sameColumn = canvas.nodes.filter(other => other.key !== node.key && other.layer === node.layer)
    for (const other of sameColumn) expect(node.y + node.height <= other.y || other.y + other.height <= node.y).toBe(true)
  }
  expect(layoutPipeline(projection)).toEqual(canvas)
})

test('Gabor 四方向来自同一个灰度节点并在能量节点汇合', () => {
  const canvas = layoutPipeline(projectPipeline(pipelineRegistry.resolve('gabor-bank', 'opencv-wasm')))
  expect(canvas.edges.filter(edge => edge.from === 'data:gray')).toHaveLength(4)
  expect(canvas.edges.filter(edge => edge.to === 'operation:gabor-energy')).toHaveLength(4)
  expect(canvas.edges.some(edge => edge.from === 'data:response-0' && edge.to === 'data:response-1')).toBe(false)
})

test('缩放固定锚点，适应视图完整包含大型画布', () => {
  const before = { x: 50, y: -20, scale: 0.5 }
  const anchor = { x: 180, y: 140 }
  const after = zoomPipeline(before, 1.5, anchor)
  expect((anchor.x - after.x) / after.scale).toBe((anchor.x - before.x) / before.scale)
  expect((anchor.y - after.y) / after.scale).toBe((anchor.y - before.y) / before.scale)
  const size = { width: 360, height: 320 }
  const canvas = { width: 5000, height: 2000 }
  const fit = fitPipeline(canvas, size)
  expect(fit.x).toBeGreaterThanOrEqual(0)
  expect(fit.y).toBeGreaterThanOrEqual(0)
  expect(fit.x + canvas.width * fit.scale).toBeLessThanOrEqual(size.width)
  expect(fit.y + canvas.height * fit.scale).toBeLessThanOrEqual(size.height)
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

test('受控图标覆盖可用，未知覆盖退回实际类型', () => {
  const node: DataNode = { id: 'item', label: 'item', schema: { type: 'custom' }, renderers: [
    { rendererId: 'custom', source: 'actual', options: { summaryIcon: 'hist' } },
  ] }
  expect(pipelineIcon(node)).toBe('hist')
  expect(pipelineIcon({ ...node, renderers: [{ ...node.renderers[0], options: { summaryIcon: 'remote-image' } }] })).toBe('data')
})
