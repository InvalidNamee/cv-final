import { DEEPLAB } from '../../operations/backend/segmentation'
import {
  buildSegmentationAlgorithm, input, output, segmentationArtifactNode, segmentationOp,
  segmentationOutputNode, segmentationStage, step,
} from './shared'

const preprocess = segmentationArtifactNode('preprocess', '输入标准化', 'imageBase64')
const high = segmentationArtifactNode('layer4', '骨干输出 C5', 'imageBase64')
const aspp = ['1×1 卷积', '空洞卷积 d=12', '空洞卷积 d=24', '空洞卷积 d=36', '全局平均池化'].map((label, index) => ({
  ...segmentationArtifactNode('aspp' + index, label, 'imageBase64'),
  visual: { role: 'conv' as const },
}))
const projection = segmentationArtifactNode('projection', '拼接投影', 'imageBase64')
const logits = segmentationArtifactNode('logits', '21 类类别得分')
const mask = segmentationOutputNode('semantic-result', '语义掩码')

export const deeplabAlgorithm = buildSegmentationAlgorithm({
  id: DEEPLAB,
  name: 'DeepLabV3 (ResNet-50)',
  description: 'ResNet-50 残差骨干提取高层特征，ASPP 用 1×1、多个膨胀率卷积和全局池化并行捕捉多尺度上下文。',
  group: 'deep',
  parameters: [],
  entryOperationId: 'dl-preprocess',
  dataNodes: [preprocess, high, ...aspp, projection, logits, mask],
  operationNodes: [
    segmentationOp('dl-preprocess', 'dl-preprocess', '输入标准化'),
    segmentationOp('dl-backbone', 'dl-backbone', 'ResNet-50 残差骨干', 'conv'),
    segmentationOp('dl-aspp', 'dl-aspp', 'ASPP 多尺度上下文', 'concat'),
    segmentationOp('dl-project', 'dl-project', '拼接投影', 'fc'),
    segmentationOp('dl-head', 'dl-head', '21 类分类头', 'fc'),
    segmentationOp('dl-mask', 'dl-mask', '语义掩码', 'softmax'),
  ],
  edges: [
    output('dl-preprocess', preprocess.id),
    input(preprocess.id, 'dl-backbone', preprocess.id),
    output('dl-backbone', high.id),
    input(high.id, 'dl-aspp', high.id),
    ...aspp.map((branch, index) => output('dl-aspp', branch.id, 'aspp' + index)),
    ...aspp.map((branch, index) => input(branch.id, 'dl-project', 'aspp' + index)),
    output('dl-project', projection.id),
    input(projection.id, 'dl-head', projection.id),
    output('dl-head', logits.id),
    input(logits.id, 'dl-mask', logits.id),
    output('dl-mask', mask.id),
  ],
  outputNodeId: mask.id,
  stages: [
    segmentationStage(
      'dl-backbone', 'ResNet-50 骨干', '最终残差特征输入 ASPP。', '#0f766e',
      ['original'], [high.id], [preprocess.id, high.id], ['dl-preprocess', 'dl-backbone'],
      [step('preprocess', '输入标准化', 'dl-preprocess', [preprocess.id]),
        step('backbone', '骨干输出', 'dl-backbone', [high.id])],
    ),
    segmentationStage(
      'dl-aspp', 'ASPP 多尺度融合', '五路并行特征拼接后投影。', '#2563eb',
      [high.id], [projection.id], [...aspp.map(branch => branch.id), projection.id], ['dl-aspp', 'dl-project'],
      [step('aspp', '多尺度分支', 'dl-aspp', aspp.map(branch => branch.id)),
        step('projection', '拼接投影', 'dl-project', [projection.id])],
    ),
    segmentationStage(
      'dl-head', '分类与掩码', '逐像素分类后还原到原图尺寸。', '#7c3aed',
      [projection.id], [mask.id], [logits.id, mask.id], ['dl-head', 'dl-mask'],
      [step('logits', '21 类分类头', 'dl-head', [logits.id]), step('mask', '语义掩码', 'dl-mask', [mask.id])],
    ),
  ],
})
