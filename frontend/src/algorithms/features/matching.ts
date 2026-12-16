import { grouped } from '../shared/stages'
import type { DataSchema } from '../../core/schema/data'
import type { Algorithm, DataNode, Edge, OperationNode } from '../../core/schema/pipeline'
import { PYTHON_BACKEND } from '../../executors/backend/spec'
import {
  blendControl,
  inliersPort,
  keypointsAPort,
  keypointsBPort,
  matchingControls,
  matchingSummary,
  panoramaPort,
  rawMatchesPort,
  warpedBPort,
} from '../../operations/backend/matching'
import { rgba } from '../../operations/opencv/schemas'
import { artifactNode, artifactView as view, classicImageContract, input, output } from '../shared/classicImage'

function portNode(id: string, name: string, schema: DataSchema) {
  return artifactNode(id, name, schema,
    schema === matchingSummary
      ? [view('matching-stats', { data: id }), view('backend-image', { image: id }, { pngField: 'imageBase64' })]
      : [view('image', { image: id })])
}

const commonData = [
  portNode(keypointsAPort.id, keypointsAPort.name, keypointsAPort.schema),
  portNode(keypointsBPort.id, keypointsBPort.name, keypointsBPort.schema),
  portNode(rawMatchesPort.id, rawMatchesPort.name, rawMatchesPort.schema),
  portNode(inliersPort.id, inliersPort.name, inliersPort.schema),
]

function bindings(mode: 'match' | 'stitch') {
  const ids = [...matchingControls.map(spec => spec.id), ...(mode === 'stitch' ? [blendControl.id] : [])]
  return Object.fromEntries(ids.map(id => [id, [{ operationNodeId: 'detect-keypoints', parameterId: id }]]))
}

function buildMatchingAlgorithm(mode: 'match' | 'stitch'): Algorithm {
  const stitch = mode === 'stitch'
  const images = ['imageA', 'imageB'] as const
  const sourceNodes: DataNode[] = images.map((role, index) => artifactNode(role, index === 0 ? '图像 A' : '图像 B', rgba, [
    view('image', { image: role }),
  ]))
  const stitchData: DataNode[] = stitch
    ? [portNode(warpedBPort.id, warpedBPort.name, warpedBPort.schema), portNode(panoramaPort.id, panoramaPort.name, panoramaPort.schema)]
    : []

  const operationNodes: OperationNode[] = [
    { id: 'detect-keypoints', operationId: 'match-detect-keypoints', parameterOverrides: { mode }, editableParameters: [] },
    { id: 'ratio-match', operationId: 'match-ratio-filter' },
    { id: 'estimate-homography', operationId: 'match-ransac-homography' },
    ...(stitch ? [
      { id: 'perspective-warp', operationId: 'stitch-perspective-warp' },
      { id: 'blend-panorama', operationId: 'stitch-overlap-blend' },
    ] : []),
  ]

  const edges: Edge[] = [
    input('imageA', 'detect-keypoints', 'imageA'),
    input('imageB', 'detect-keypoints', 'imageB'),
    output('detect-keypoints', keypointsAPort.id),
    output('detect-keypoints', keypointsBPort.id),
    input(keypointsAPort.id, 'ratio-match', keypointsAPort.id),
    input(keypointsBPort.id, 'ratio-match', keypointsBPort.id),
    output('ratio-match', rawMatchesPort.id),
    input(rawMatchesPort.id, 'estimate-homography', rawMatchesPort.id),
    output('estimate-homography', inliersPort.id),
    ...(stitch ? [
      input('imageA', 'perspective-warp', 'imageA'),
      input('imageB', 'perspective-warp', 'imageB'),
      input(inliersPort.id, 'perspective-warp', inliersPort.id),
      output('perspective-warp', warpedBPort.id),
      input('imageA', 'blend-panorama', 'imageA'),
      input(warpedBPort.id, 'blend-panorama', warpedBPort.id),
      output('blend-panorama', panoramaPort.id),
    ] : []),
  ]

  const algorithm: Algorithm = {
    id: 'feature-' + mode,
    version: stitch ? '2.1.0' : '2.0.0',
    executorId: PYTHON_BACKEND.id,
    name: stitch ? '图像拼接' : '特征点匹配',
    tags: ['feature', 'matching'],
    description: stitch
      ? '先完成双图特征匹配与 RANSAC 单应性估计，再对图 B 做透视投影并与图 A 融合拼接。'
      : '分步提取 SIFT / ORB 关键点、执行 BFMatcher 与 Lowe 比率筛选，并由 RANSAC 估计单应性矩阵。',
    sampleContract: {
      ...classicImageContract,
      inputs: images.map(name => ({ ...classicImageContract.inputs[0], name })),
    },
    sampleBindings: { imageA: 'imageA', imageB: 'imageB' },
    defaultSampleIds: [],
    parameters: stitch ? [...matchingControls, blendControl] : matchingControls,
    parameterBindings: bindings(mode),
    pipeline: {
      id: `feature-${mode}-pipeline`,
      dataNodes: [...sourceNodes, ...commonData, ...stitchData],
      operationNodes,
      edges,
      stages: [],
      inputNodeIds: [...images],
      outputNodeIds: stitch ? [panoramaPort.id] : [inliersPort.id],
    },
  }
  return stitch
    ? grouped(algorithm,
      ['matching-geometry', '特征匹配与几何估计', ['detect-keypoints', 'ratio-match', 'estimate-homography']],
      ['warp-and-blend', '透视变换与融合', ['perspective-warp', 'blend-panorama']])
    : grouped(algorithm,
      ['match-pair', '双图特征与比率筛选', ['detect-keypoints', 'ratio-match']],
      ['geometry', 'RANSAC 几何估计', ['estimate-homography']])
}

export const matchingExperiments: Algorithm[] = (['match', 'stitch'] as const).map(buildMatchingAlgorithm)
