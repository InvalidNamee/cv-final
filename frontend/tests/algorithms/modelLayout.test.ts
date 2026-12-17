import {test, expect} from 'vitest'
import { pipelineRegistry, pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { trackingProjection } from '../../src/workspace/tracking/trackingPipeline'
import {projectPipeline} from '../../src/core/pipeline/projection'
import {computeElkLayout, type SceneEdge} from '../../src/workspace/pipeline/elkLayout'
import { segmentHitsRect } from '../fixtures/layout'

function crossings(edges: readonly SceneEdge[]) {
  const segments = edges.flatMap(edge => edge.points.slice(1).map((end,i) => ({
    edge, start: edge.points[i], end,
  })))
  const result = []
  for (const h of segments.filter(s => s.start.y === s.end.y)) {
    for (const v of segments.filter(s => s.start.x === s.end.x)) {
      if (v.start.x > Math.min(h.start.x,h.end.x) && v.start.x < Math.max(h.start.x,h.end.x)
        && h.start.y > Math.min(v.start.y,v.end.y) && h.start.y < Math.max(v.start.y,v.end.y)) {
        result.push([h.edge.from,h.edge.to,v.edge.from,v.edge.to])
      }
    }
  }
  return result
}

test.each([
  'fasterrcnn_resnet50_fpn_v2', 'yolov8n', 'lraspp_mobilenet_v3_large', 'deeplabv3_resnet50',
])('%s 的全部阶段开合组合无交叉或孤立输出', async id => {
  const plan = pipelineRegistry.resolve(id, 'python-backend')
  const projection = projectPipeline(plan)
  expect(projection.stages).toHaveLength(3)
  for (const data of plan.algorithm.pipeline.dataNodes) {
    if (plan.algorithm.pipeline.outputNodeIds.includes(data.id)) continue
    expect(projection.graph.some(op => op.inputs.some(input => input.data.id === data.id)), data.id).toBe(true)
  }
  for (let mask = 0; mask < 8; mask++) {
    const folded = projection.stages.filter((_, i) => mask & (1 << i)).map(stage => stage.id)
    for (const aspectWidth of [0, 451, 240]) {
      const sizing = aspectWidth ? Object.fromEntries(plan.algorithm.pipeline.dataNodes.map(node =>
        [node.id, { aspectWidth, aspectHeight: 300 }])) : undefined
      const layout = await computeElkLayout(projection, new Set(folded), sizing)
      expect(crossings(layout.edges), folded.join(',') + ' width=' + aspectWidth).toEqual([])
    }
  }
})


test.each(pipelineRegistrations.algorithms.map(a => a.id))('%s 默认、全开、全关与单段切换', async id => {
  const plan = pipelineRegistry.resolve(id, pipelineRegistry.algorithm(id)!.executorId ?? 'opencv-wasm')
  const projection = projectPipeline(plan)
  await verifyLayout(id, projection, plan.algorithm.pipeline.outputNodeIds)
}, 30000)

test.each(['yunet', 'haar'] as const)('%s 实时图四种关联与跳帧配置的所有阶段组合', async detector => {
  for (const tracker of ['bytetrack', 'sort'] as const) {
    for (const bypass of [true, false]) {
      const projection = trackingProjection(detector, tracker, bypass)
      await verifyLayout([detector, tracker, bypass].join('/'), projection, ['tracks'], true)
    }
  }
}, 30000)

async function verifyLayout(id: string, projection: ReturnType<typeof projectPipeline>, outputIds: readonly string[], exhaustive = false) {
  const stages = projection.stages.filter(stage => stage.collapsible)
  const operationColors = new Map(projection.graph.map(op => [op.id, op.color]))
  const all = stages.map(stage => stage.id)
  const initial = stages.filter(stage => stage.defaultCollapsed).map(stage => stage.id)
  const cases = new Set([initial.join(), '', all.join()])
  for (const [index, stage] of all.entries()) {
    cases.add(all.filter(key => initial.includes(key) !== (stage === key)).join())
    if (initial.length && index > 0) cases.add(all.slice(index - 1, index + 1).join())
  }
  if (exhaustive) {
    for (let mask = 0; mask < 2 ** all.length; mask++) cases.add(all.filter((_, i) => mask & (1 << i)).join())
  }
  for (const list of cases) {
    const folded = new Set(list ? list.split(',') : [])
    const layout = await computeElkLayout(projection, folded)
    for (const node of layout.nodes) {
      if (node.kind === 'operation' && node.color !== operationColors.get(node.id)) throw Error(node.key + ' 与控件色标不一致')
      if (node.y < 0 || node.y + node.height > layout.height) throw Error(node.key + ' 超出画布')
      for (const box of layout.stageBoxes) {
        if (node.stageId === box.id && node.y < box.y + box.headerHeight) throw Error(node.key + ' 遮住阶段标题')
      }
    }
    const keys = new Set(layout.nodes.map(n => n.key))
    const links = new Set(layout.edges.map(e => e.from + '→' + e.to))
    for (const stage of stages.filter(s => folded.has(s.id))) {
      for (const data of stage.inputNodeIds) {
        const owner = stages.find(s => folded.has(s.id) && s.internalDataNodeIds.includes(data))
        const source = owner ? 'stage:' + owner.id : 'data:' + data
        expect(links.has(source + '→stage:' + stage.id), id + ' 缺少 ' + data + ' → ' + stage.id).toBe(true)
      }
    }
    expect(layout.nodes.filter(n => n.kind === 'stage')).toHaveLength(folded.size)
    expect(layout.stageBoxes).toHaveLength(all.length - folded.size)
    for (const [index, a] of layout.stageBoxes.entries()) {
      for (const b of layout.stageBoxes.slice(index + 1)) {
        if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
          throw Error(a.id + ' 与 ' + b.id + ' 阶段重叠 ' + list)
        }
      }
    }
    for (const output of outputIds) {
      expect(keys.has('data:' + output)).toBe(true)
      expect(layout.edges.some(e => e.from === 'data:' + output && e.to.startsWith('stage:'))).toBe(false)
    }
    for (const e of layout.edges) {
      if (!keys.has(e.from) || !keys.has(e.to)) throw Error('丢失端点 ' + e.id)
      for (let i = 1; i < e.points.length; i++) {
        const a = e.points[i - 1], b = e.points[i]
        if (a.x !== b.x && a.y !== b.y) throw Error('非正交 ' + e.id)
        for (const node of layout.nodes) {
          if (node.key !== e.from && node.key !== e.to && segmentHitsRect(a, b, node)) {
            throw Error(e.id + ' 穿过 ' + node.key + ' 折叠 ' + list)
          }
        }
      }
    }
    expect(crossings(layout.edges), id + ':' + list).toEqual([])
  }
}
