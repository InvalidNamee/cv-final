import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import {
  buildCompressedStageSlices,
  RIGHT_FACE_SCREEN_SCALE,
  resolveOperationMetrics,
  resolveTensorBoxSize,
} from '../../src/workspace/pipeline/tensorSizing'
import type { DataNode } from '../../src/core/schema/pipeline'

test('矩阵按列行比投影，动态行数就绪前也使用右侧薄板', () => {
  const data = pipelineRegistry.resolve('geometric-normalize', 'opencv-wasm').data.get('transform')!
  const unknown = { ...data, schema: { ...data.schema, shape: ['N', 3] } }
  for (const [size, aspect] of [
    [resolveTensorBoxSize(data), 1.5],
    [resolveTensorBoxSize(unknown), 1],
    [resolveTensorBoxSize(unknown, { aspectWidth: 3, aspectHeight: 9 }), 1 / 3],
  ] as const) {
    expect(size.style.geometryKind).toBe('image-slab')
    expect(size.boxDepth * RIGHT_FACE_SCREEN_SCALE / size.boxHeight).toBeCloseTo(aspect)
  }
})

test('深度学习张量随空间下采样和通道扩展呈单调 3D 缩放，语义色板区分角色', () => {
  const plan = pipelineRegistry.resolve('resnet18', 'python-backend')
  const preprocess = plan.data.get('preprocessing')!
  const stemConv = plan.data.get('res-stem-conv1-feat')!
  const deepBlock = plan.data.get('l4-b1-out-feat')!
  const globalFeat = plan.data.get('global-feature')!
  const preds = plan.data.get('predictions')!

  const mPre = resolveTensorBoxSize(preprocess)
  const mStem = resolveTensorBoxSize(stemConv)
  const mDeep = resolveTensorBoxSize(deepBlock)
  const mGlobal = resolveTensorBoxSize(globalFeat)
  const mPred = resolveTensorBoxSize(preds)

  // 224 -> 112 -> 7 空间高度单调递减
  expect(mPre.boxHeight).toBeGreaterThan(mStem.boxHeight)
  expect(mStem.boxHeight).toBeGreaterThan(mDeep.boxHeight)
  // 3 -> 64 -> 512 通道厚度单调递增
  expect(mStem.boxWidth).toBeGreaterThan(mPre.boxWidth)
  expect(mDeep.boxWidth).toBeGreaterThan(mStem.boxWidth)

  expect(mDeep.shapeLabel).toBe('512×7×7')
  expect(mGlobal.style.role).toBe('fc')
  expect(mPred.style.role).toBe('softmax')
  expect(mStem.style.fill).not.toBe(mPred.style.fill)

  // 运行时实际张量 shape 优先覆盖静态提示
  const runtimeOverridden = resolveTensorBoxSize(deepBlock, { shape: [1, 1024, 14, 14] })
  expect(runtimeOverridden.shapeLabel).toBe('1024×14×14')
  expect(runtimeOverridden.boxWidth).toBeGreaterThan(mDeep.boxWidth)
})

test('传统图像薄板按输入宽高比缩放并约束上下界，非图像节点映射对应语义几何', () => {
  const plan = pipelineRegistry.resolve('histogram-equalization', 'opencv-wasm')
  const original = plan.data.get('original')!
  const freq = plan.data.get('frequency')!

  const wide = resolveTensorBoxSize(original, { aspectWidth: 800, aspectHeight: 400 })
  const tall = resolveTensorBoxSize(original, { aspectWidth: 400, aspectHeight: 800 })
  expect(wide.style.geometryKind).toBe('image-slab')
  expect(wide.boxWidth).toBeLessThan(wide.boxDepth)
  expect(tall.boxWidth).toBeLessThan(tall.boxDepth)
  expect(wide.boxDepth * RIGHT_FACE_SCREEN_SCALE / wide.boxHeight).toBeCloseTo(2, 1)
  expect(tall.boxDepth * RIGHT_FACE_SCREEN_SCALE / tall.boxHeight).toBeCloseTo(0.5, 1)
  expect(wide.boxDepth * RIGHT_FACE_SCREEN_SCALE).toBeLessThanOrEqual(105)
  expect(tall.boxHeight).toBeLessThanOrEqual(92)

  const output = plan.data.get('equalized')!
  const outputSize = resolveTensorBoxSize(output, { aspectWidth: 800, aspectHeight: 400 })
  expect(outputSize.boxWidth).toBe(8)
  expect(outputSize.boxDepth * RIGHT_FACE_SCREEN_SCALE / outputSize.boxHeight).toBeCloseTo(2, 1)

  const heatmap = pipelineRegistry.resolve('resnet18', 'python-backend').data.get('res-stem-conv1-feat')!
  const featureSize = resolveTensorBoxSize(heatmap)
  expect(featureSize.style.geometryKind).toBe('tensor')
  expect(featureSize.boxDepth).toBeGreaterThan(featureSize.boxWidth)
  expect(featureSize.boxDepth * RIGHT_FACE_SCREEN_SCALE / featureSize.boxHeight).toBeCloseTo(1, 1)

  const hist = resolveTensorBoxSize(freq)
  expect(hist.style.geometryKind).toBe('hist-bars')
})

test('汇聚操作节点识别为绿色 add/concat 球体，折叠阶段生成紧凑压合切片复合块', () => {
  const resPlan = pipelineRegistry.resolve('resnet18', 'python-backend')
  const addNode = resPlan.algorithm.pipeline.operationNodes.find(op => op.id === 'l1-b0-add')!
  const addMetrics = resolveOperationMetrics(addNode)
  expect(addMetrics.style.geometryKind).toBe('op-sphere')
  expect(addMetrics.style.role).toBe('add')
  expect(addMetrics.style.fill).toBe('#4ade80')

  const vggPlan = pipelineRegistry.resolve('vgg16', 'python-backend')
  const vggProj = projectPipeline(vggPlan)
  const block3 = vggProj.stages.find(s => s.id === 'vgg-block-3')!
  const dataMap = new Map<string, DataNode>(vggPlan.data)
  const compressed = buildCompressedStageSlices(block3, dataMap)
  expect(compressed.slices.length).toBeGreaterThanOrEqual(3)
  expect(compressed.slices.at(-1)?.role).toBe('pool')
  expect(compressed.dimLabel).toContain('28×28')
  expect(compressed.boxWidth).toBeGreaterThan(0)
})

test('所有分区数据节点均使用斜投影，后端图像与输入采用同一宽高比', () => {
  const hint = { aspectWidth: 800, aspectHeight: 600 }
  for (const category of pipelineRegistry.categories.values()) {
    for (const id of category.algorithmIds) {
      const algorithm = pipelineRegistry.algorithm(id)!
      for (const node of algorithm.pipeline.dataNodes) {
        const size = resolveTensorBoxSize(node, hint)
        expect(size.spatial, id + '/' + node.id).toBe(true)
      }
    }
  }
  for (const [id, node] of [['threshold', 'gray'], ['threshold', 'mask'], ['sliding_window_hog', 'pyramid']]) {
    const plan = pipelineRegistry.resolve(id, 'python-backend')
    const original = resolveTensorBoxSize(plan.data.get('original')!, hint)
    const image = resolveTensorBoxSize(plan.data.get(node)!, hint)
    expect(image.style.geometryKind).toBe('image-slab')
    expect([image.boxWidth, image.boxHeight, image.boxDepth]).toEqual([original.boxWidth, original.boxHeight, original.boxDepth])
  }
})
