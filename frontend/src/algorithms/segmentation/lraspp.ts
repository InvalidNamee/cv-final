import { LRASPP } from '../../operations/backend/segmentation'
import {
  buildSegmentationAlgorithm, input, output, segmentationArtifactNode, segmentationOp,
  segmentationOutputNode, segmentationStage, step,
} from './shared'

const preprocess = segmentationArtifactNode('preprocess', '输入标准化', 'imageBase64')
const low = segmentationArtifactNode('low', '低层细节特征', 'imageBase64')
const high = segmentationArtifactNode('high', '高层语义特征', 'imageBase64')
const gate = segmentationArtifactNode('gate', '全局门控', 'imageBase64')
const highScores = segmentationArtifactNode('highScores', '高层分类响应', 'imageBase64')
const lowScores = segmentationArtifactNode('lowScores', '低层分类响应', 'imageBase64')
const fusion = segmentationArtifactNode('fusion', '高低层融合', 'imageBase64')
const logits = segmentationArtifactNode('logits', '21 类类别得分')
const mask = segmentationOutputNode('semantic-result', '语义掩码')

export const lrasppAlgorithm = buildSegmentationAlgorithm({
  id: LRASPP,
  name: 'LRASPP (MobileNetV3-Large)',
  description: 'MobileNetV3-Large 倒残差骨干分出低层细节与高层语义，用全局池化门控融合后逐像素预测 21 类。',
  group: 'deep',
  parameters: [],
  entryOperationId: 'lr-preprocess',
  dataNodes: [preprocess, low, high, gate, highScores, lowScores, fusion, logits, mask],
  operationNodes: [
    segmentationOp('lr-preprocess', 'lr-preprocess', '输入标准化'),
    segmentationOp('lr-backbone', 'lr-backbone', 'MobileNetV3 高低层', 'conv'),
    segmentationOp('lr-gate', 'lr-gate', '全局池化门控', 'attention'),
    segmentationOp('lr-high', 'lr-high', '门控加权与高层分类', 'conv'),
    segmentationOp('lr-low', 'lr-low', '低层分类响应'),
    segmentationOp('lr-fuse', 'lr-fuse', '高低层相加', 'add'),
    segmentationOp('lr-head', 'lr-head', '上采样与类别得分', 'fc'),
    segmentationOp('lr-mask', 'lr-mask', '语义掩码', 'softmax'),
  ],
  edges: [
    output('lr-preprocess', preprocess.id),
    input(preprocess.id, 'lr-backbone', preprocess.id),
    output('lr-backbone', low.id, 'low'),
    output('lr-backbone', high.id, 'high'),
    input(high.id, 'lr-gate', high.id),
    output('lr-gate', gate.id, 'gate'),
    input(high.id, 'lr-high', high.id),
    input(gate.id, 'lr-high', gate.id),
    input(low.id, 'lr-high', low.id),
    output('lr-high', highScores.id),
    input(low.id, 'lr-low', low.id),
    output('lr-low', lowScores.id),
    input(highScores.id, 'lr-fuse', highScores.id),
    input(lowScores.id, 'lr-fuse', lowScores.id),
    output('lr-fuse', fusion.id),
    input(fusion.id, 'lr-head', fusion.id),
    output('lr-head', logits.id),
    input(logits.id, 'lr-mask', logits.id),
    output('lr-mask', mask.id),
  ],
  outputNodeId: mask.id,
  stages: [
    segmentationStage(
      'lr-backbone', 'MobileNetV3 骨干', '提取低层细节与高层语义。', '#0f766e',
      ['original'], [low.id, high.id], [preprocess.id, low.id, high.id], ['lr-preprocess', 'lr-backbone'],
      [step('preprocess', '输入标准化', 'lr-preprocess', [preprocess.id]),
        step('features', '高低层特征', 'lr-backbone', [low.id, high.id])],
    ),
    segmentationStage(
      'lr-fusion', '门控与双路融合', '高层加权上采样后分类，与低层分类响应相加。', '#2563eb',
      [low.id, high.id], [fusion.id], [gate.id, highScores.id, lowScores.id, fusion.id],
      ['lr-gate', 'lr-high', 'lr-low', 'lr-fuse'],
      [step('gate', '全局池化门控', 'lr-gate', [gate.id]),
        step('high-response', '门控加权与高层分类', 'lr-high', [highScores.id]),
        step('low-response', '低层分类响应', 'lr-low', [lowScores.id]),
        step('fusion', '高低层相加', 'lr-fuse', [fusion.id])],
    ),
    segmentationStage(
      'lr-head', '上采样与掩码', '上采样到输入尺寸并输出 21 类语义掩码。', '#be123c',
      [fusion.id], [mask.id], [logits.id, mask.id], ['lr-head', 'lr-mask'],
      [step('head', '上采样与类别得分', 'lr-head', [logits.id]),
        step('mask', '语义掩码', 'lr-mask', [mask.id])],
    ),
  ],
})
