import { expect, test } from 'vitest'
import { pipelineRegistry, pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { currentKey } from '../../src/core/data/experimentCache'

// 算法、主结果、默认展开阶段、收起数量、随步骤检查的辅助末端产物。
const inventory: [string, string, string, number, string][] = [
  ['color-space', 'gray', '', 0, 'hue saturation value'],
  ['gray-normalize', 'normalized', '', 0, 'stats'],
  ['geometric-normalize', 'normalized', '', 0, 'transform'],
  ['median-filter', 'filtered', '', 0, ''],
  ['contrast-adjust', 'adjusted', '', 0, 'before-frequency after-frequency'],
  ['gabor-enhancement', 'image', 'prepare filter', 0, ''],
  ['edge-derivative', 'image', 'prepare filter', 0, ''],
  ['log-dog', 'image', '', 0, 'first second response'],
  ['integral-image', 'integral', '', 0, ''],
  ['connected-components', 'colored', 'binary regions', 0, 'labels stats'],
  ['gaussian', 'smooth', 'prepare filter', 0, ''],
  ['histogram-equalization', 'equalized', 'histogram-mapping histogram-apply', 0, 'count after-frequency'],
  ['preset-convolution', 'filtered', 'prepare filter', 0, ''],
  ['canny', 'edges', 'preprocess gradient canny', 0, 'gaussian-weights gaussian-response magnitude angle component-labels'],
  ['harris', 'corners', 'response-stage selection', 0, 'response'],
  ['fast-corners', 'corners', 'candidates-stage suppress', 0, ''],
  ['sift', 'sift-descriptors', 'scales describe', 0, ''],
  ['orb', 'corners', '', 0, 'descriptors'],
  ['gabor-bank', 'energy', 'direction-0', 3, ''],
  ['kmeans', 'quantized', 'cluster-stage recolor', 0, 'labels'],
  ['bow', 'histogram', 'local dictionary', 0, 'keypoints assignments'],
  ['feature-fusion', 'fused', 'gray-branch gradient-branch', 0, 'magnitude squared'],
  ['feature-match', 'inliers', 'match-pair geometry', 0, ''],
  ['feature-stitch', 'panorama', 'matching-geometry warp-and-blend', 0, ''],
  ['bow_svm', 'predictions', 'local classifier', 0, ''],
  ['hog_svm', 'predictions', 'features classifier', 0, ''],
  ['lbp_color_tree', 'predictions', 'texture-color-features classifier', 0, 'lbp-map'],
  ['alexnet', 'predictions', 'alexnet-shallow alexnet-deep', 0, ''],
  ['vgg16', 'predictions', 'vgg-block-1 vgg-block-5', 3, ''],
  ['googlenet', 'predictions', 'stem inception-3a inception-5b', 7, ''],
  ['resnet18', 'predictions', 'resnet-stem resnet-l2-b0 resnet-l4-b1', 6, ''],
  ['mobilenet_v3_large', 'predictions', 'mb-bneck-5 mb-bneck-15', 13, ''],
  ['vit_b_16', 'predictions', 'vit-enc1 vit-enc12', 10, ''],
  ['sliding_window_hog', 'detections', 'sw-pyramid sw-descriptor sw-output', 0, ''],
  ['selective_search', 'candidates', 'ss-initial ss-merge', 0, ''],
  ['fasterrcnn_resnet50_fpn_v2', 'detections', 'fr-backbone fr-rpn fr-output', 0, ''],
  ['yolov8n', 'detections', 'yolo-backbone yolo-neck yolo-output', 0, ''],
  ['threshold', 'binary-result', 'th-source-stage th-mask-stage', 0, ''],
  ['watershed', 'regions-result', 'ws-binary-stage ws-markers-stage ws-watershed-stage', 0, ''],
  ['color_kmeans', 'clusters-result', 'km-clusters-stage km-regions-stage', 0, ''],
  ['deeplabv3_resnet50', 'semantic-result', 'dl-backbone dl-aspp dl-head', 0, ''],
  ['lraspp_mobilenet_v3_large', 'semantic-result', 'lr-backbone lr-fusion lr-head', 0, ''],
]

test('注册表与阶段清单双向一致', () => {
  const ids = inventory.map(([id]) => id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(pipelineRegistrations.algorithms.map(a => a.id).sort()).toEqual(ids.sort())
})

test.each(inventory)('%s 阶段、主结果与观察量', (id, output, opened, closed, evidence) => {
  const alg = pipelineRegistry.algorithm(id)!
  const remote = ['sift', 'feature-match', 'feature-stitch'].includes(id)
    || ['image-classification', 'object-detection', 'image-segmentation'].some(category =>
      pipelineRegistry.categories.get(category)!.algorithmIds.includes(id))
  const executor = remote ? 'python-backend' : 'opencv-wasm'
  expect(alg.executorId ?? 'opencv-wasm').toBe(executor)
  const plan = pipelineRegistry.resolve(id, executor)
  const view = projectPipeline(plan)
  const groups = view.stages.filter(stage => stage.collapsible)
  expect(groups.filter(s => !s.defaultCollapsed).map(s => s.id).join(' ')).toBe(opened)
  expect(groups.filter(s => s.defaultCollapsed)).toHaveLength(closed)
  expect(view.outputs.map(d => d.id)).toEqual([output])
  const members = groups.flatMap(stage => stage.operationNodeIds)
  expect(new Set(members).size).toBe(members.length)
  for (const stage of groups) {
    expect(stage.steps.map(s => s.operationNodeId).sort()).toEqual([...stage.operationNodeIds].sort())
    expect(stage.inputNodeIds.some(input => stage.outputNodeIds.includes(input))).toBe(false)
  }
  const consumed = new Set(view.graph.flatMap(op => op.inputs.map(i => i.data.id)))
  const extras = view.graph.flatMap(op => op.outputs.map(o => o.data.id)).filter(k => k !== output && !consumed.has(k))
  expect(extras.sort()).toEqual(evidence.split(' ').filter(Boolean).sort())
  for (const key of extras) expect(view.producers[key]).toBeTruthy()
})

test.each([
  ['gaussian', 'apply-kernel', 'gray weights'],
  ['preset-convolution', 'apply-kernel', 'gray weights'],
  ['gabor-enhancement', 'gabor-filter', 'gray weights'],
  ['edge-derivative', 'apply-edge', 'gray weights'],
  ['connected-components', 'components', 'binary'],
  ['contrast-adjust', 'compute-before', 'gray'],
  ['contrast-adjust', 'compute-after', 'adjusted'],
  ['histogram-equalization', 'gray-apply-lookup', 'gray lookup'],
  ['harris', 'harris-response', 'gray'],
  ['harris', 'harris-select', 'gray'],
  ['fast-corners', 'fast-suppress', 'gray candidates'],
  ['orb', 'orb-mark', 'gray keypoints'],
  ['sift', 'detect-sift-kp', 'sift-scale-space'],
  ['sift', 'encode-sift-desc', 'sift-keypoints'],
  ['kmeans', 'quantize', 'original centers'],
  ['bow', 'bow-dictionary', 'descriptors'],
  ['bow', 'bow-histogram', 'descriptors centers'],
  ['feature-fusion', 'fusion', 'gray-normalized angle-normalized'],
  ['bow_svm', 'encode-bow', 'sift-keypoints'],
  ['bow_svm', 'svm-classify', 'bow-histogram'],
  ['hog_svm', 'hog-svm-classify', 'hog-map'],
  ['lbp_color_tree', 'concat-features', 'lbp-hist hsv-hist'],
  ['lbp_color_tree', 'tree-classify', 'fused-hist'],
  ['watershed', 'ws-distance', 'opened'],
  ['watershed', 'ws-background', 'opened'],
  ['watershed', 'ws-watershed', 'original markers'],
])('%s 的 %s 保留真实数据来源', (id, op, inputs) => {
  const plan = pipelineRegistry.resolve(id, pipelineRegistry.algorithm(id)!.executorId ?? 'opencv-wasm')
  expect([...plan.operations.get(op)!.inputs.values()].map(node => node.id)).toEqual(inputs.split(' '))
})

test.each([['vit_b_16', 'image-classification'], ['feature-stitch', 'feature-extraction']])(
  '%s 的新拓扑不能读取旧版本的当前状态', (id, category) => {
    const version = pipelineRegistry.algorithm(id)!.version
    const key = (v: string) => currentKey(id, category, 'sample', v, 'python-backend')
    expect(key(version)).not.toBe(key('2.0.0'))
  },
)

test('ViT 两条捷径分别来自块输入与第一次相加，第二次归一化只进入前馈层', () => {
  const plan = pipelineRegistry.resolve('vit_b_16', 'python-backend')
  const op = (id: string) => plan.operations.get(id)!
  expect(op('vit-patch-embed').parameters.detailKey).toBe('conv_proj')
  expect(op('vit-tokens').parameters.detailKey).toBe('tokens')
  for (let i = 1; i <= 12; i++) {
    const key = 'vit-enc' + i
    expect(op(key + '-sc1').inputs.get('in')!.id).toBe(i === 1 ? 'vit-tokens-feat' : 'vit-enc' + (i-1) + '-out-feat')
    expect(op(key + '-sc2').inputs.get('in')!.id).toBe(key + '-add1-feat')
    expect(op(key + '-sc2').parameters.detailKey).toBe('enc' + i + '_add1')
    expect(op(key + '-ln2').inputs.get('in')!.id).toBe(key + '-add1-feat')
    expect(op(key + '-mlp').inputs.get('in')!.id).toBe(key + '-ln2-feat')
    expect([...op(key + '-out').inputs.values()].map(d => d.id)).toEqual([key + '-mlp-feat', key + '-sc2-feat'])
  }
})
