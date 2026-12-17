import type { Mesh, MeshBasicMaterial } from 'three'
import { createPipelineSceneGraph, PATH_ACCENT } from '../../src/workspace/pipeline/threeScene'
import { computeElkLayout } from '../../src/workspace/pipeline/elkLayout'
import { expect, test } from 'vitest'
import { renderToString } from 'katex'
import { architectureProjection, trackingProjection } from '../../src/workspace/tracking/trackingPipeline'

test.each(['yunet', 'haar'] as const)('%s 检测、预测与关联的输入输出及步骤讲解', detector => {
  for (const tracker of ['bytetrack', 'sort'] as const) {
    const plan = trackingProjection(detector, tracker, true)
    const inputs = (id: string) => plan.graph.find(op => op.id === id)?.inputs.map(i => i.data.id)
    expect(plan.stages.every(s => !s.defaultCollapsed)).toBe(true)
    if (detector === 'yunet') {
      expect(inputs('fpn')).toEqual(['c3', 'c4', 'c5'])
      expect(inputs('decode')).toEqual(['cls', 'obj', 'bbox', 'kps'])
      expect(plan.producers.detections).toBe('decode')
      expect(plan.steps.find(s => s.id === 'heads')?.presentation.description).toContain('12 个 ONNX 输出')
    } else {
      expect(inputs('fpn')).toBeUndefined()
      expect(inputs('scan')).toEqual(['sums'])
      expect(inputs('cascade')).toEqual(['windows'])
      expect(plan.producers.detections).toBe('merge')
    }
    expect(inputs('predict')).toEqual(['history'])
    expect(inputs('match')).toEqual(['detections', 'predicted'])
    expect(inputs('rescue')).toEqual(tracker === 'bytetrack' ? ['first'] : undefined)
    expect(inputs('manage')).toEqual(['matches', 'predicted'])
    expect(trackingProjection(detector, tracker, false).graph.find(o => o.id === 'manage')?.inputs).toHaveLength(1)
    for (const { presentation, nodes } of plan.steps) {
      expect(nodes.length).toBeGreaterThan(0)
      expect(presentation.description).toBeTruthy()
      expect(presentation.codeTemplates?.[0].source).toBeTruthy()
      expect(renderToString(presentation.formulas![0].latex)).toContain('katex')
    }
  }
})

test('纯预测只切换旁路线材质，恢复检测时重用原场景', async () => {
  const layout = await computeElkLayout(trackingProjection('yunet', 'bytetrack', true), new Set())
  const graph = createPipelineSceneGraph()
  try {
    graph.updateLayout(layout)
    const meshes = graph.edgeGroup.children as Mesh[]
    const original = meshes.map(mesh => mesh.material)
    graph.syncState({ highlightedPath: new Set(['data:predicted', 'op:manage']) })
    const changed = meshes.filter((mesh, i) => mesh.material !== original[i])
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.length).toBeLessThan(meshes.length)
    for (const mesh of changed) expect('#' + (mesh.material as MeshBasicMaterial).color.getHexString()).toBe(PATH_ACCENT)
    graph.syncState({})
    expect(meshes.every((mesh, i) => mesh.material === original[i])).toBe(true)
  } finally {
    graph.dispose()
  }
})

test.each(['yunet', 'haar', 'bytetrack', 'sort'] as const)('独立架构图 %s 节点完整且可通过 ELK 布局', async arch => {
  const plan = architectureProjection(arch, arch === 'bytetrack')
  const ids = plan.graph.map(op => op.id)
  if (arch === 'yunet') expect(ids).toEqual(['sample', 'backbone', 'fpn', 'heads', 'decode'])
  if (arch === 'haar') expect(ids).toEqual(['sample', 'gray', 'integral', 'scan', 'cascade', 'merge'])
  if (arch === 'bytetrack') expect(ids).toEqual(['predict', 'match', 'rescue', 'manage'])
  if (arch === 'sort') expect(ids).toEqual(['predict', 'match', 'manage'])
  const layout = await computeElkLayout(plan, new Set())
  expect(layout.nodes.length).toBeGreaterThan(0)
})
