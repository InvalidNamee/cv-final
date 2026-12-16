import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import type { RuntimeValue } from '../../src/core/execution/contracts'
import type { DataNode } from '../../src/core/schema/pipeline'
import { buildMiniPreview } from '../../src/workspace/pipeline/miniPreview'
import { pipelineIcon } from '../../src/workspace/pipeline/pipelineIcons'

function mat(rows: number, cols: number, data: number[], dtype = 'float32') {
  return {
    rows,
    cols,
    channels: () => 1,
    data,
    data32F: data,
    data64F: data,
    data32S: data,
    data16S: data,
    __dtype: dtype,
  }
}

function sampleBackendArtifact(node: DataNode): RuntimeValue | undefined {
  const { type } = node.schema
  if (type === 'classification-traditional-hist') {
    return { schema: node.schema, value: { histograms: { H: [1, 3, 2], S: [4, 2, 1] } } }
  }
  if (type === 'classification-global-feature') {
    return {
      schema: node.schema,
      value: { layerName: 'avgpool', shape: [1, 512], l2Norm: 12.4, mean: 0.42, std: 0.31, activeRatio: 0.86, activationBins: [0.2, 0.8, 1.0, 0.3] },
    }
  }
  if (type === 'classification-predictions' || type === 'classification-traditional-decision') {
    return {
      schema: node.schema,
      value: { predictions: [{ classIndex: 1, label: 'cat', labelZh: '猫', logit: 8, score: 0.88 }] },
    }
  }
  if (type === 'classification-preprocess') {
    return {
      schema: node.schema,
      value: { normalizedStats: { R: { mean: 0.5 }, G: { mean: 0.3 }, B: { mean: 0.2 } } },
    }
  }
  if (type === 'classification-feature-map') {
    return {
      schema: node.schema,
      value: { activationSummary: { min: 0, max: 2, mean: 0.5, std: 0.3, activeRatio: 0.7 } },
    }
  }
  if (type === 'detection-artifact') {
    const id = node.id
    if (id === 'cls') {
      return { schema: node.schema, value: { kind: 'classification', topScores: [{ label: 'cat', labelZh: '猫', score: 0.91 }] } }
    }
    if (id === 'reg') {
      return { schema: node.schema, value: { kind: 'regression', stats: { meanAbs: 0.1, maxAbs: 0.4 }, sample: [[0.1, -0.2, 0.05, 0.3]] } }
    }
    if (id === 'heads') {
      return { schema: node.schema, value: { kind: 'heads', scales: [{ id: 'P3', maxScore: 0.8, aboveThreshold: 4 }, { id: 'P4', maxScore: 0.6, aboveThreshold: 2 }] } }
    }
    if (id === 'scores') {
      return { schema: node.schema, value: { kind: 'scores', threshold: 0.5, histogram: { edges: [-1, 0, 1, 2], counts: [5, 12, 3] } } }
    }
    if (id === 'merge') {
      return { schema: node.schema, value: { kind: 'merge', candidateTotal: 320, kValues: [150, 300, 450], strategy: 'fast' } }
    }
    if (id === 'preprocess') {
      return { schema: node.schema, value: { kind: 'preprocess', channelStats: { R: { mean: 0.2 }, G: { mean: 0.3 }, B: { mean: 0.1 } } } }
    }
    return { schema: node.schema, value: { kind: 'features', items: [{ activationSummary: { min: 0, max: 1, mean: 0.4, std: 0.2, activeRatio: 0.6 } }] } }
  }
  if (type === 'detection-output') {
    return { schema: node.schema, value: { empty: false, detections: [{ label: 'cat', labelZh: '猫', score: 0.92 }] } }
  }
  if (type === 'segmentation-artifact') {
    if (node.id === 'source') {
      return { schema: node.schema, value: { kind: 'source', mode: 'otsu', threshold: 120, candidates: [{ threshold: 60, variance: 10 }, { threshold: 120, variance: 80 }] } }
    }
    if (node.id === 'logits') {
      return { schema: node.schema, value: { kind: 'logits', topClasses: [{ index: 8, label: 'cat', labelZh: '猫', score: 0.65, color: [64, 0, 0] }] } }
    }
    return { schema: node.schema, value: { kind: 'features', items: [{ activationSummary: { min: 0, max: 1, mean: 0.4, std: 0.2, activeRatio: 0.6 } }] } }
  }
  if (type === 'segmentation-output') {
    return { schema: node.schema, value: { allBackground: false, classes: [{ index: 8, label: 'cat', labelZh: '猫', share: 0.35, color: [64, 0, 0] }] } }
  }
  if (type === 'matching-summary') {
    return { schema: node.schema, value: { rawMatchCount: 40, goodMatchCount: 24, inlierCount: 18, inlierRatio: 0.75 } }
  }
  if (type === 'sift-artifact') {
    return { schema: node.schema, value: { kind: 'scale-space', sigma: 1.6, nOctaveLayers: 3 } }
  }
  if (type === 'matrix' || type === 'kernel' || type === 'gradient' || type === 'descriptor' || type === 'labels' || type === 'image') {
    return { schema: node.schema, value: mat(3, 3, [1, 2, 3, 4, 5, 6, 7, 8, 9]) }
  }
  if (type === 'series') {
    return { schema: node.schema, value: mat(16, 1, Array.from({ length: 16 }, (_, i) => i + 1)) }
  }
  if (type === 'keypoints') {
    return { schema: node.schema, value: mat(2, 2, [10, 20, 30, 40]) }
  }
  return undefined
}

test('图像分类、目标检测、图像分割与匹配结构体产物均生成对应真实迷你预览', () => {
  const tradHist = buildMiniPreview('hist', {
    schema: { type: 'classification-traditional-hist' },
    value: { histograms: { H: [2, 6, 4], S: [1, 3, 5] } },
  })
  expect(tradHist?.kind).toBe('hist')
  if (tradHist?.kind === 'hist') expect(tradHist.colors?.length).toBeGreaterThan(0)

  const globalFeat = buildMiniPreview('grid', {
    schema: { type: 'classification-global-feature' },
    value: { activeRatio: 0.7, l2Norm: 8, mean: 0.2, std: 0.1, activationBins: [0.1, 0.5, 1.0, 0.2] },
  })
  expect(globalFeat?.kind).toBe('hist')

  const legacyGlobal = buildMiniPreview('grid', {
    schema: { type: 'classification-global-feature' },
    value: { activeRatio: 0.7, l2Norm: 8, mean: 0.2, std: 0.1 },
  })
  expect(legacyGlobal?.kind).toBe('ranked-bars')

  const preds = buildMiniPreview('curve', {
    schema: { type: 'classification-predictions' },
    value: { predictions: [{ label: 'tabby', labelZh: '虎斑猫', score: 0.85 }] },
  })
  expect(preds).toEqual({
    kind: 'ranked-bars',
    items: [{ label: '虎斑猫', value: 0.85, color: '#255c99' }],
  })

  const svmScores = buildMiniPreview('data', {
    schema: { type: 'detection-artifact' },
    value: { kind: 'scores', threshold: 0.5, histogram: { edges: [-1, 0, 1, 2], counts: [2, 8, 4] } },
  })
  expect(svmScores?.kind).toBe('hist')
  if (svmScores?.kind === 'hist') expect(svmScores.thresholdPos).toBeCloseTo(0.5)

  const ssMerge = buildMiniPreview('data', {
    schema: { type: 'detection-artifact' },
    value: { kind: 'merge', candidateTotal: 256, kValues: [150, 300, 450], strategy: 'fast' },
  })
  expect(ssMerge?.kind).toBe('ranked-bars')
  if (ssMerge?.kind === 'ranked-bars') expect(ssMerge.caption).toContain('256')

  const yoloHeads = buildMiniPreview('data', {
    schema: { type: 'detection-artifact' },
    value: { kind: 'heads', scales: [{ id: 'P3', maxScore: 0.7, aboveThreshold: 3 }, { id: 'P5', maxScore: 0.9, aboveThreshold: 2 }] },
  })
  expect(yoloHeads?.kind).toBe('ranked-bars')

  const segLogits = buildMiniPreview('data', {
    schema: { type: 'segmentation-artifact' },
    value: { kind: 'logits', topClasses: [{ index: 0, labelZh: '背景', score: 0.7, color: [0, 0, 0] }, { index: 8, labelZh: '猫', score: 0.3, color: [64, 0, 0] }] },
  })
  expect(segLogits?.kind).toBe('ranked-bars')
  if (segLogits?.kind === 'ranked-bars') {
    expect(segLogits.items[0].color).toBe('#64748b')
    expect(segLogits.items[1].color).toBe('rgb(64, 0, 0)')
  }

  const otsuSource = buildMiniPreview('data', {
    schema: { type: 'segmentation-artifact' },
    value: { kind: 'source', mode: 'otsu', threshold: 128, candidates: [{ threshold: 30, variance: 12 }, { threshold: 128, variance: 95 }, { threshold: 210, variance: 20 }] },
  })
  expect(otsuSource?.kind).toBe('curve')
  if (otsuSource?.kind === 'curve') expect(otsuSource.markerPos).toBeCloseTo(128 / 255)
})

test('合法空结果、哨兵关键点与显式跳过均返回明确状态预览且保留原始语义图标', () => {
  const emptyMat = buildMiniPreview('points', {
    schema: { type: 'keypoints' },
    value: { rows: 0, cols: 4 },
  })
  expect(emptyMat).toEqual({ kind: 'status', tone: 'empty', title: '有效空结果', icon: 'points' })

  const sentinelPts = buildMiniPreview('points', {
    schema: { type: 'keypoints' },
    value: mat(1, 4, [-1, -1, 0, 0]),
  })
  expect(sentinelPts).toEqual({ kind: 'status', tone: 'empty', title: '有效空结果', icon: 'points' })

  const skipped = buildMiniPreview('data', {
    schema: { type: 'detection-artifact' },
    value: { skipped: true, reason: '图像尺寸过小' },
  })
  expect(skipped).toEqual({ kind: 'status', tone: 'skipped', title: '已跳过', icon: 'data' })
})

test('全部 42 个已注册算法的每个数据节点均具备真实图像或非空迷你预览能力', () => {
  let nodeCount = 0
  for (const category of pipelineRegistry.categories.values()) {
    for (const algId of category.algorithmIds) {
      const alg = pipelineRegistry.algorithm(algId)!
      for (const node of alg.pipeline.dataNodes) {
        nodeCount++
        const imgRenderer = node.renderers.find(r =>
          r.source === 'actual' && pipelineRegistry.renderers.get(r.rendererId)?.definition.component === 'ImageRenderer')
        if (imgRenderer?.options?.pngField === 'labelsBase64') {
          throw new Error(`${algId}/${node.id} 仍错误绑定 labelsBase64`)
        }
        const artifact = sampleBackendArtifact(node)
        const mini = buildMiniPreview(pipelineIcon(node), artifact)
        expect(Boolean(imgRenderer || mini), `${algId}/${node.id} (${node.schema.type}) 缺少运行后预览`).toBe(true)
      }
    }
  }
  expect(nodeCount).toBeGreaterThan(150)
})
