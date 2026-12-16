import {
  detectionsPort, hogPort, pyramidPort, scoresPort, slidingWindowParameters, windowsPort, nmsPort, SLIDING_WINDOW,
} from '../../operations/backend/detection'
import {
  buildDetectionAlgorithm, detectionArtifactNode, detectionOp, detectionOutputNode, detectionStage,
  input, output, step,
} from './shared'

const pyramid = detectionArtifactNode(pyramidPort.id, '尺度金字塔', 'imageBase64')
const windows = detectionArtifactNode(windowsPort.id, '滑窗采样', 'imageBase64')
const hog = detectionArtifactNode(hogPort.id, 'HOG 描述子', 'windowImageBase64')
const scores = detectionArtifactNode(scoresPort.id, 'SVM 判别分数')
const nms = detectionArtifactNode(nmsPort.id, '抑制前后对照', 'imageBase64')
const detections = detectionOutputNode(detectionsPort.id, '行人检测框')

export const slidingWindowAlgorithm = buildDetectionAlgorithm({
  id: SLIDING_WINDOW,
  name: '滑窗 HOG + SVM',
  description: '图像金字塔逐层滑窗，HOG 描述子经默认行人 SVM 判别，再用 NMS 合并重叠框。',
  group: 'traditional',
  parameters: slidingWindowParameters,
  entryOperationId: 'hog-pyramid',
  dataNodes: [pyramid, windows, hog, scores, nms, detections],
  operationNodes: [
    detectionOp('hog-pyramid', 'hog-pyramid', '尺度金字塔'),
    detectionOp('hog-windows', 'hog-windows', '滑窗采样'),
    detectionOp('hog-descriptor', 'hog-descriptor', 'HOG 方向特征'),
    detectionOp('hog-svm', 'hog-svm', 'SVM 评分'),
    detectionOp('hog-nms', 'hog-nms', '重叠框抑制'),
    detectionOp('hog-detect', 'hog-detect', '行人检测框', 'softmax'),
  ],
  edges: [
    output('hog-pyramid', pyramid.id),
    input(pyramid.id, 'hog-windows', pyramid.id),
    output('hog-windows', windows.id),
    input(windows.id, 'hog-descriptor', windows.id),
    output('hog-descriptor', hog.id),
    input(hog.id, 'hog-svm', hog.id),
    output('hog-svm', scores.id),
    input(scores.id, 'hog-nms', scores.id),
    output('hog-nms', nms.id),
    input(nms.id, 'hog-detect', nms.id),
    output('hog-detect', detections.id),
  ],
  outputNodeId: detections.id,
  outputPortId: detectionsPort.id,
  stages: [
    detectionStage(
      'sw-pyramid', '尺度金字塔与滑窗', '逐层缩小图像并按窗口步幅扫描，坐标换算回原图。', '#b45309',
      ['original'], [windows.id], [pyramid.id, windows.id], ['hog-pyramid', 'hog-windows'],
      [step('pyramid', '尺度金字塔', 'hog-pyramid', [pyramid.id]),
        step('windows', '滑窗采样', 'hog-windows', [windows.id])],
    ),
    detectionStage(
      'sw-descriptor', 'HOG 与 SVM', '代表窗口的 HOG 方向特征与线性 SVM 判别分数。', '#0f766e',
      [windows.id], [scores.id], [hog.id, scores.id], ['hog-descriptor', 'hog-svm'],
      [step('hog', 'HOG 方向特征', 'hog-descriptor', [hog.id]),
        step('scores', 'SVM 判别分数', 'hog-svm', [scores.id])],
    ),
    detectionStage(
      'sw-output', '抑制与输出', 'NMS 合并重叠窗口并给出原图坐标下的行人框。', '#2563eb',
      [scores.id], [detections.id], [nms.id, detections.id], ['hog-nms', 'hog-detect'],
      [step('nms', '重叠框抑制', 'hog-nms', [nms.id]),
        step('detections', '行人检测框', 'hog-detect', [detections.id])],
    ),
  ],
})
