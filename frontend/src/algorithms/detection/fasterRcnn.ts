import {
  clsPort, detectionsPort, FASTER_RCNN, fasterRcnnParameters, fpnPort, layerPorts, nmsPort,
  preprocessPort, regPort, roiPort, rpnPort,
} from '../../operations/backend/detection'
import {
  buildDetectionAlgorithm, detectionArtifactNode, detectionOp, detectionOutputNode, detectionStage,
  input, output, step,
} from './shared'

const preprocess = detectionArtifactNode(preprocessPort.id, '输入标准化', 'imageBase64')
const layers = layerPorts.map((port, index) => ({
  ...detectionArtifactNode(port.id, `C${index + 2} · Layer${index + 1}`, 'imageBase64'),
  visual: { role: 'conv' as const },
}))
const fpn = detectionArtifactNode(fpnPort.id, 'FPN 多尺度特征', 'imageBase64')
const rpn = detectionArtifactNode(rpnPort.id, '区域提议', 'imageBase64')
const roi = detectionArtifactNode(roiPort.id, 'RoIAlign 对齐特征', 'imageBase64')
const cls = detectionArtifactNode(clsPort.id, '分类分支响应')
const reg = detectionArtifactNode(regPort.id, '框回归分支响应')
const nms = detectionArtifactNode(nmsPort.id, '抑制前后对照', 'imageBase64')
const detections = detectionOutputNode(detectionsPort.id, '检测框')

export const fasterRcnnAlgorithm = buildDetectionAlgorithm({
  id: FASTER_RCNN,
  name: 'Faster R-CNN (ResNet-50 FPN V2)',
  description: '两阶段检测：ResNet-50 残差骨干与 FPN 多尺度融合，RPN 生成区域提议，RoIAlign 后由分类与框回归双头输出。',
  group: 'deep',
  parameters: fasterRcnnParameters,
  entryOperationId: 'fr-preprocess',
  dataNodes: [preprocess, ...layers, fpn, rpn, roi, cls, reg, nms, detections],
  operationNodes: [
    detectionOp('fr-preprocess', 'fr-preprocess', '输入标准化'),
    detectionOp('fr-backbone', 'fr-backbone', '残差骨干', 'conv'),
    detectionOp('fr-fpn', 'fr-fpn', 'FPN 多尺度融合', 'concat'),
    detectionOp('fr-rpn', 'fr-rpn', 'RPN 区域提议'),
    detectionOp('fr-roi', 'fr-roi', 'RoIAlign 对齐', 'pool'),
    detectionOp('fr-heads', 'fr-heads', '分类与框回归双头', 'fc'),
    detectionOp('fr-nms', 'fr-nms', '解码与抑制'),
    detectionOp('fr-detect', 'fr-detect', '检测框', 'softmax'),
  ],
  edges: [
    output('fr-preprocess', preprocess.id),
    input(preprocess.id, 'fr-backbone', preprocess.id),
    ...layers.map(layer => output('fr-backbone', layer.id)),
    ...layers.map(layer => input(layer.id, 'fr-fpn', layer.id)),
    output('fr-fpn', fpn.id),
    input(fpn.id, 'fr-rpn', fpn.id),
    output('fr-rpn', rpn.id),
    input(fpn.id, 'fr-roi', fpn.id),
    input(rpn.id, 'fr-roi', rpn.id),
    output('fr-roi', roi.id),
    input(roi.id, 'fr-heads', roi.id),
    output('fr-heads', cls.id),
    output('fr-heads', reg.id),
    input(rpn.id, 'fr-nms', rpn.id),
    input(cls.id, 'fr-nms', cls.id),
    input(reg.id, 'fr-nms', reg.id),
    output('fr-nms', nms.id),
    input(nms.id, 'fr-detect', nms.id),
    output('fr-detect', detections.id),
  ],
  outputNodeId: detections.id,
  outputPortId: detectionsPort.id,
  stages: [
    detectionStage(
      'fr-backbone', 'ResNet-50 与 FPN', '从四层残差特征构建 P2–P6。', '#0f766e',
      ['original'], [fpn.id], [preprocess.id, ...layers.map(layer => layer.id), fpn.id],
      ['fr-preprocess', 'fr-backbone', 'fr-fpn'],
      [step('preprocess', '输入标准化', 'fr-preprocess', [preprocess.id]),
        step('backbone', 'C2–C5', 'fr-backbone', layers.map(layer => layer.id)),
        step('fpn', '特征金字塔', 'fr-fpn', [fpn.id])],
    ),
    detectionStage(
      'fr-rpn', '区域提议与对齐', 'RPN 生成提议框，RoIAlign 在对应尺度采样。', '#2563eb',
      [fpn.id], [roi.id, rpn.id], [rpn.id, roi.id], ['fr-rpn', 'fr-roi'],
      [step('rpn', '区域提议', 'fr-rpn', [rpn.id]), step('roi', '区域对齐', 'fr-roi', [roi.id])],
    ),
    detectionStage(
      'fr-output', '分类、回归与抑制', '分类与回归双头输出按类别筛选。', '#7c3aed',
      [roi.id, rpn.id], [detections.id], [cls.id, reg.id, nms.id, detections.id], ['fr-heads', 'fr-nms', 'fr-detect'],
      [step('heads', '分类与框回归', 'fr-heads', [cls.id, reg.id]),
        step('nms', '分类别抑制', 'fr-nms', [nms.id]), step('detections', '检测框', 'fr-detect', [detections.id])],
    ),
  ],
})
