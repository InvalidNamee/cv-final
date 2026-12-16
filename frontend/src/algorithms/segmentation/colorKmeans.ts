import { KMEANS, kmeansParameters } from '../../operations/backend/segmentation'
import {
  buildSegmentationAlgorithm, input, output, segmentationArtifactNode, segmentationOp,
  segmentationOutputNode, segmentationStage, step,
} from './shared'

const samples = segmentationArtifactNode('samples', '像素采样', 'imageBase64')
const clusters = segmentationArtifactNode('clusters', '聚类标签与中心', 'labelsBase64')
const regions = segmentationOutputNode('clusters-result', '颜色区域')

export const colorKmeansAlgorithm = buildSegmentationAlgorithm({
  id: KMEANS,
  name: '颜色 K-Means',
  description: '把全图 RGB 像素作为样本交给 K-Means，按颜色中心重新着色得到颜色区域。',
  group: 'traditional',
  parameters: kmeansParameters,
  entryOperationId: 'km-sample',
  dataNodes: [samples, clusters, regions],
  operationNodes: [
    segmentationOp('km-sample', 'km-sample', '像素采样'),
    segmentationOp('km-cluster', 'km-cluster', 'K-Means 聚类', 'pool'),
    segmentationOp('km-regions', 'km-regions', '颜色区域', 'softmax'),
  ],
  edges: [
    output('km-sample', samples.id),
    input(samples.id, 'km-cluster', samples.id),
    output('km-cluster', clusters.id),
    input(clusters.id, 'km-regions', clusters.id),
    output('km-regions', regions.id),
  ],
  outputNodeId: regions.id,
  stages: [
    segmentationStage(
      'km-clusters-stage', '样本与聚类', '全图像素参与聚类，抽样展示颜色分布。', '#2563eb',
      ['original'], [clusters.id], [samples.id, clusters.id], ['km-sample', 'km-cluster'],
      [step('samples', '像素采样', 'km-sample', [samples.id]), step('clusters', 'K-Means 聚类', 'km-cluster', [clusters.id])],
    ),
    segmentationStage(
      'km-regions-stage', '区域与色板', '按簇中心重着色并对应区域编号。', '#0f766e',
      [clusters.id], [regions.id], [regions.id], ['km-regions'],
      [step('regions', '颜色区域', 'km-regions', [regions.id])],
    ),
  ],
})
