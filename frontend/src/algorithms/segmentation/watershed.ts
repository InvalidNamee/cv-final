import { WATERSHED, watershedParameters } from '../../operations/backend/segmentation'
import {
  buildSegmentationAlgorithm, input, output, segmentationArtifactNode, segmentationOp,
  segmentationOutputNode, segmentationStage, step,
} from './shared'

const gray = segmentationArtifactNode('gray', '灰度与二值化', 'imageBase64')
const binary = segmentationArtifactNode('binary', 'Otsu 二值化', 'imageBase64')
const opened = segmentationArtifactNode('opened', '开运算去噪', 'imageBase64')
const distance = segmentationArtifactNode('distance', '距离变换', 'imageBase64')
const seeds = segmentationArtifactNode('seeds', '前景种子', 'imageBase64')
const background = segmentationArtifactNode('background', '确定背景', 'imageBase64')
const unknown = segmentationArtifactNode('unknown', '未知带', 'imageBase64')
const markers = segmentationArtifactNode('markers', '区域标记', 'imageBase64')
const regions = segmentationOutputNode('regions-result', '分水岭区域')

export const watershedAlgorithm = buildSegmentationAlgorithm({
  id: WATERSHED,
  name: '分水岭分割',
  description: 'Otsu 二值化与开运算去噪后，用距离变换确定前景种子，把前景膨胀区域外的像素标为确定背景，未知带交给分水岭生长出区域边界。',
  group: 'traditional',
  parameters: watershedParameters,
  entryOperationId: 'ws-gray',
  dataNodes: [gray, binary, opened, distance, seeds, background, unknown, markers, regions],
  operationNodes: [
    segmentationOp('ws-gray', 'ws-gray', '灰度与二值化'),
    segmentationOp('ws-binary', 'ws-binary', 'Otsu 二值化'),
    segmentationOp('ws-open', 'ws-open', '开运算去噪'),
    segmentationOp('ws-distance', 'ws-distance', '距离变换', 'pool'),
    segmentationOp('ws-seeds', 'ws-seeds', '前景种子'),
    segmentationOp('ws-background', 'ws-background', '确定背景'),
    segmentationOp('ws-unknown', 'ws-unknown', '未知带', 'concat'),
    segmentationOp('ws-markers', 'ws-markers', '区域标记'),
    segmentationOp('ws-watershed', 'ws-watershed', '分水岭生长', 'softmax'),
  ],
  edges: [
    output('ws-gray', gray.id),
    input(gray.id, 'ws-binary', gray.id),
    output('ws-binary', binary.id),
    input(binary.id, 'ws-open', binary.id),
    output('ws-open', opened.id),
    input(opened.id, 'ws-distance', opened.id),
    output('ws-distance', distance.id),
    input(distance.id, 'ws-seeds', distance.id),
    output('ws-seeds', seeds.id),
    input(opened.id, 'ws-background', opened.id),
    output('ws-background', background.id),
    input(seeds.id, 'ws-unknown', seeds.id),
    input(background.id, 'ws-unknown', background.id),
    output('ws-unknown', unknown.id),
    input(seeds.id, 'ws-markers', seeds.id),
    input(unknown.id, 'ws-markers', unknown.id),
    output('ws-markers', markers.id),
    input('original', 'ws-watershed', 'input'),
    input(markers.id, 'ws-watershed', markers.id),
    output('ws-watershed', regions.id),
  ],
  outputNodeId: regions.id,
  stages: [
    segmentationStage(
      'ws-binary-stage', '二值化与去噪', '灰度化和 Otsu 分割后开运算去噪。', '#b45309',
      ['original'], [opened.id], [gray.id, binary.id, opened.id], ['ws-gray', 'ws-binary', 'ws-open'],
      [step('gray', '灰度化', 'ws-gray', [gray.id]), step('binary', 'Otsu 二值化', 'ws-binary', [binary.id]),
        step('open', '开运算去噪', 'ws-open', [opened.id])],
    ),
    segmentationStage(
      'ws-markers-stage', '前景、背景与标记', '根据距离选取种子，与背景支路合成标记。', '#0f766e',
      [opened.id], [markers.id], [distance.id, seeds.id, background.id, unknown.id, markers.id],
      ['ws-distance', 'ws-seeds', 'ws-background', 'ws-unknown', 'ws-markers'],
      [step('distance', '距离变换', 'ws-distance', [distance.id]), step('seeds', '前景种子', 'ws-seeds', [seeds.id]),
        step('background', '确定背景', 'ws-background', [background.id]),
        step('unknown', '未知带', 'ws-unknown', [unknown.id]), step('markers', '区域标记', 'ws-markers', [markers.id])],
    ),
    segmentationStage(
      'ws-watershed-stage', '分水岭边界', '标记为种子在原图上生长，输出边界与区域数。', '#be123c',
      ['original', markers.id], [regions.id], [regions.id], ['ws-watershed'],
      [step('watershed', '分水岭生长', 'ws-watershed', [regions.id])],
    ),
  ],
})
