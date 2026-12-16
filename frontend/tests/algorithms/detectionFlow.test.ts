import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { computeElkLayout } from '../../src/workspace/pipeline/elkLayout'

const faster = 'fasterrcnn_resnet50_fpn_v2'
function plan(id: string) {
  return pipelineRegistry.resolve(id, 'python-backend')
}

function presentation(algorithm: string, op: string) {
  return plan(algorithm).sequence.find(s => s.node.id === op)!.definition.presentation
}

async function verifyPaths(id: string, expected: Record<string, string[]>) {
  const resolved = plan(id)
  const projection = projectPipeline(resolved)
  const folded = new Set(projection.stages.map(stage => stage.id))
  const collapsed = await computeElkLayout(projection, folded)
  const expanded = await computeElkLayout(projection, new Set())
  for (const [op, sources] of Object.entries(expected)) {
    const target = projection.stages.find(stage => stage.operationNodeIds.includes(op))!
    const edges = expanded.edges.filter(e => e.to === 'op:' + op)
    expect(edges.map(e => e.from).sort()).toEqual(sources.map(key => 'data:' + key).sort())
    for (const source of sources) {
      const origin = resolved.algorithm.pipeline.stages.find(stage => stage.dataNodeIds.includes(source))!
      expect(edges.find(e => e.port === source)?.from).toBe('data:' + source)
      if (origin.id === target.id) continue
      expect(origin.outputNodeIds).toContain(source)
      expect(target.inputNodeIds).toContain(source)
      expect(collapsed.edges).toContainEqual(expect.objectContaining({
        from: 'stage:' + origin.id, to: 'stage:' + target.id, port: source,
      }))
    }
  }
}

test('选择性搜索按区域内部差异与两个区域大小合并', () => {
  const spec = presentation('selective_search', 'ss-segment')
  const formula = spec.formulas![0].latex
  for (const token of ['min', 'Int', '|A|', '|B|']) expect(formula).toContain(token)
  expect(spec.description).toContain('平滑')
  expect(spec.codeTemplates![0].source).toContain('sigma=0.8')
})

test('RoI 对全列归一化后抽取稀疏前景列', () => {
  const spec = presentation(faster, 'fr-heads')
  expect(spec.codeTemplates![0].source).toContain('softmax(dim=-1)[:, valid]')
  expect(spec.formulas![0].latex).toContain('softmax')
})

test('FPN 的四路输入跨阶段折叠后仍可追踪', async () => {
  await verifyPaths(faster, { 'fr-fpn': ['layer1', 'layer2', 'layer3', 'layer4'] })
})

test('RoIAlign 接收 P2–P5 和提议框，RPN 使用 P2–P6', async () => {
  await verifyPaths(faster, { 'fr-rpn': ['fpn'], 'fr-roi': ['fpn', 'rpn'], 'fr-nms': ['rpn', 'cls', 'reg'] })
  expect(presentation(faster, 'fr-roi').description).toContain('P2–P5')
  expect(presentation(faster, 'fr-rpn').description).toContain('P2–P6')
})

test('滑窗只示范代表窗口，选择性搜索保留真实候选与合并示意', async () => {
  await verifyPaths('sliding_window_hog', { 'hog-descriptor': ['windows'], 'hog-nms': ['scores'] })
  expect(presentation('sliding_window_hog', 'hog-descriptor').description).toContain('代表窗口')
  await verifyPaths('selective_search', { 'ss-merge': ['segmentation'], 'ss-topn': ['merge'] })
  expect(presentation('selective_search', 'ss-merge').description).toContain('示意')
})

test('YOLO 保留骨干跳连和第 15、18、21 层检测输入', async () => {
  await verifyPaths('yolov8n', {
    'yolo-topdown': ['backbone', 'y6'],
    'yolo-p3': ['y12', 'y4'],
    'yolo-bottomup': ['y15', 'y12'],
    'yolo-p5': ['y18', 'backbone'],
    'yolo-heads': ['y15', 'y18', 'y21'],
  })
})
