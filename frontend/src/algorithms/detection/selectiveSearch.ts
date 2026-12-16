import {
  candidatesPort, mergePort, selectiveSearchParameters, SELECTIVE_SEARCH, segmentationPort,
} from '../../operations/backend/detection'
import {
  buildDetectionAlgorithm, detectionArtifactNode, detectionOp, detectionOutputNode, detectionStage,
  input, output, step,
} from './shared'

const segmentation = detectionArtifactNode(segmentationPort.id, '初始过分割', 'imageBase64')
const merge = detectionArtifactNode(mergePort.id, '层次合并策略')
const candidates = detectionOutputNode(candidatesPort.id, '候选框（非检测结果）')

export const selectiveSearchAlgorithm = buildDetectionAlgorithm({
  id: SELECTIVE_SEARCH,
  name: '选择性搜索',
  description: '图分割得到初始超像素，按颜色、纹理、尺寸与填充相似度层次合并，输出候选区域框。',
  group: 'traditional',
  parameters: selectiveSearchParameters,
  entryOperationId: 'ss-segment',
  dataNodes: [segmentation, merge, candidates],
  operationNodes: [
    detectionOp('ss-segment', 'ss-segment', '初始过分割'),
    detectionOp('ss-merge', 'ss-merge', '层次合并策略'),
    detectionOp('ss-topn', 'ss-topn', 'Top-N 候选框', 'softmax'),
  ],
  edges: [
    output('ss-segment', segmentation.id),
    input(segmentation.id, 'ss-merge', segmentation.id),
    output('ss-merge', merge.id),
    input(merge.id, 'ss-topn', merge.id),
    output('ss-topn', candidates.id),
  ],
  outputNodeId: candidates.id,
  outputPortId: candidatesPort.id,
  stages: [
    detectionStage(
      'ss-initial', '初始过分割', 'HSV 图像经 GraphSegmentation 得到初始超像素分区。', '#b45309',
      ['original'], [segmentation.id], [segmentation.id], ['ss-segment'],
      [step('segment', '初始过分割', 'ss-segment', [segmentation.id])],
    ),
    detectionStage(
      'ss-merge', '层次合并与 Top-N', '按多路相似度合并区域，并按库返回顺序截取前 N 个候选框。', '#2563eb',
      [segmentation.id], [candidates.id], [merge.id, candidates.id], ['ss-merge', 'ss-topn'],
      [step('merge', '层次合并策略', 'ss-merge', [merge.id]),
        step('topn', 'Top-N 候选框', 'ss-topn', [candidates.id])],
    ),
  ],
})
