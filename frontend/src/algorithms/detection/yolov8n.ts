import {
  backbonePort, detectionsPort, headsPort, nmsPort, preprocessPort, y4, y6, y12, y15, y18, y21, YOLOV8N,
  yolov8nParameters,
} from '../../operations/backend/detection'
import {
  buildDetectionAlgorithm, detectionArtifactNode, detectionOp, detectionOutputNode, detectionStage,
  input, output, step,
} from './shared'

const preprocess = detectionArtifactNode(preprocessPort.id, '等比缩放补边', 'imageBase64')
const backbone = detectionArtifactNode(backbonePort.id, backbonePort.name, 'imageBase64')
const features = [y4, y6, y12, y15, y18, y21].map(port => detectionArtifactNode(port.id, port.name, 'imageBase64'))
const heads = detectionArtifactNode(headsPort.id, '三尺度预测头')
const nms = detectionArtifactNode(nmsPort.id, '抑制前后对照', 'imageBase64')
const detections = detectionOutputNode(detectionsPort.id, '检测框')

export const yolov8nAlgorithm = buildDetectionAlgorithm({
  id: YOLOV8N,
  name: 'YOLOv8n',
  description: '单阶段检测：C2f 与 SPPF 骨干、自顶向下与自底向上融合、三尺度预测头，解码与 NMS 后映射回原图。',
  group: 'deep',
  parameters: yolov8nParameters,
  entryOperationId: 'yolo-preprocess',
  dataNodes: [preprocess, backbone, ...features, heads, nms, detections],
  operationNodes: [
    detectionOp('yolo-preprocess', 'yolo-preprocess', '等比缩放补边'),
    detectionOp('yolo-backbone', 'yolo-backbone', 'C2f 与 SPPF 骨干', 'conv'),
    detectionOp('yolo-topdown', 'yolo-topdown', '上采样融合 P4', 'concat'),
    detectionOp('yolo-p3', 'yolo-p3', '上采样融合 P3', 'concat'),
    detectionOp('yolo-bottomup', 'yolo-bottomup', '下采样融合 P4', 'concat'),
    detectionOp('yolo-p5', 'yolo-p5', '下采样融合 P5', 'concat'),
    detectionOp('yolo-heads', 'yolo-heads', '三尺度预测头', 'fc'),
    detectionOp('yolo-nms', 'yolo-nms', '解码与抑制'),
    detectionOp('yolo-detect', 'yolo-detect', '检测框', 'softmax'),
  ],
  edges: [
    output('yolo-preprocess', preprocess.id),
    input(preprocess.id, 'yolo-backbone', preprocess.id),
    ...[y4, y6, backbone].map(node => output('yolo-backbone', node.id)),
    input(y6.id, 'yolo-topdown', y6.id),
    input(backbone.id, 'yolo-topdown', backbone.id),
    output('yolo-topdown', y12.id),
    input(y12.id, 'yolo-p3', y12.id),
    input(y4.id, 'yolo-p3', y4.id),
    output('yolo-p3', y15.id),
    input(y15.id, 'yolo-bottomup', y15.id),
    input(y12.id, 'yolo-bottomup', y12.id),
    output('yolo-bottomup', y18.id),
    input(y18.id, 'yolo-p5', y18.id),
    input(backbone.id, 'yolo-p5', backbone.id),
    output('yolo-p5', y21.id),
    ...[y15, y18, y21].map(node => input(node.id, 'yolo-heads', node.id)),
    output('yolo-heads', heads.id),
    input(heads.id, 'yolo-nms', heads.id),
    output('yolo-nms', nms.id),
    input(nms.id, 'yolo-detect', nms.id),
    output('yolo-detect', detections.id),
  ],
  outputNodeId: detections.id,
  outputPortId: detectionsPort.id,
  stages: [
    detectionStage(
      'yolo-backbone', 'C2f 与 SPPF 骨干', '提取第 4、6、9 层特征。', '#0f766e',
      ['original'], [y4.id, y6.id, backbone.id], [preprocess.id, y4.id, y6.id, backbone.id],
      ['yolo-preprocess', 'yolo-backbone'],
      [step('preprocess', '等比缩放补边', 'yolo-preprocess', [preprocess.id]),
        step('backbone', '骨干特征', 'yolo-backbone', [y4.id, y6.id, backbone.id])],
    ),
    detectionStage(
      'yolo-neck', '双向特征融合', '上下行路径复用不同尺度的骨干和中间特征。', '#2563eb',
      [backbone.id, y6.id, y4.id], [y15.id, y18.id, y21.id], [y12.id, y15.id, y18.id, y21.id],
      ['yolo-topdown', 'yolo-p3', 'yolo-bottomup', 'yolo-p5'],
      [step('topdown', y12.name, 'yolo-topdown', [y12.id]), step('p3', y15.name, 'yolo-p3', [y15.id]),
        step('bottomup', y18.name, 'yolo-bottomup', [y18.id]), step('p5', y21.name, 'yolo-p5', [y21.id])],
    ),
    detectionStage(
      'yolo-output', '三尺度预测与抑制', '解码 P3–P5 并执行 NMS。', '#7c3aed',
      [y15.id, y18.id, y21.id], [detections.id], [heads.id, nms.id, detections.id],
      ['yolo-heads', 'yolo-nms', 'yolo-detect'],
      [step('heads', '三尺度预测头', 'yolo-heads', [heads.id]),
        step('nms', '解码与抑制', 'yolo-nms', [nms.id]), step('detections', '检测框', 'yolo-detect', [detections.id])],
    ),
  ],
})
