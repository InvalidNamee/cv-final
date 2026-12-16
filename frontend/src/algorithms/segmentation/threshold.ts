import { THRESHOLD, thresholdParameters } from '../../operations/backend/segmentation'
import {
  buildSegmentationAlgorithm, input, output, segmentationArtifactNode, segmentationOp,
  segmentationOutputNode, segmentationStage, step,
} from './shared'

const gray = segmentationArtifactNode('gray', '灰度与直方图', 'imageBase64')
const source = segmentationArtifactNode('source', '阈值来源', 'thresholdMapBase64')
const mask = segmentationArtifactNode('mask', '二值掩码', 'imageBase64')
const binary = segmentationOutputNode('binary-result', '二值分割结果')

export const thresholdAlgorithm = buildSegmentationAlgorithm({
  id: THRESHOLD,
  name: '阈值分割',
  description: '固定阈值、Otsu 自动阈值或局部均值阈值逐像素比较，得到前景和背景二值掩码。',
  group: 'traditional',
  parameters: thresholdParameters,
  entryOperationId: 'th-gray',
  dataNodes: [gray, source, mask, binary],
  operationNodes: [
    segmentationOp('th-gray', 'th-gray', '灰度与直方图'),
    segmentationOp('th-source', 'th-source', '阈值来源'),
    segmentationOp('th-mask', 'th-mask', '逐像素比较'),
    segmentationOp('th-result', 'th-result', '二值分割结果', 'softmax'),
  ],
  edges: [
    output('th-gray', gray.id),
    input(gray.id, 'th-source', gray.id),
    output('th-source', source.id),
    input(gray.id, 'th-mask', gray.id),
    input(source.id, 'th-mask', source.id),
    output('th-mask', mask.id),
    input(mask.id, 'th-result', mask.id),
    output('th-result', binary.id),
  ],
  outputNodeId: binary.id,
  stages: [
    segmentationStage(
      'th-source-stage', '灰度统计与阈值来源', '灰度直方图、固定值、Otsu 或局部均值。', '#2563eb',
      ['original'], [gray.id, source.id], [gray.id, source.id], ['th-gray', 'th-source'],
      [step('gray', '灰度与直方图', 'th-gray', [gray.id]), step('source', '阈值来源', 'th-source', [source.id])],
    ),
    segmentationStage(
      'th-mask-stage', '逐像素比较与掩码', '按 I > T 生成二值掩码并输出叠加与占比。', '#0f766e',
      [gray.id, source.id], [binary.id], [mask.id, binary.id], ['th-mask', 'th-result'],
      [step('mask', '逐像素比较', 'th-mask', [mask.id]),
        step('binary', '二值分割结果', 'th-result', [binary.id])],
    ),
  ],
})
