import type { Algorithm } from '../../core/schema/pipeline'
import { PYTHON_BACKEND } from '../../executors/backend/spec'
import {
  siftControls,
  siftDescriptorsPort,
  siftGrayPort,
  siftKeypointsPort,
  siftScaleSpacePort,
} from '../../operations/backend/matching'
import { rgba } from '../../operations/opencv/schemas'
import { artifactNode, artifactView as view, classicImageContract, input, output } from '../shared/classicImage'

export const siftAlgorithm: Algorithm = {
  id: 'sift',
  name: 'SIFT 特征',
  description: '构建高斯与 DoG 尺度空间，检出极值关键点、分配主方向并生成 128 维局部描述子。',
  version: '2.0.0',
  executorId: PYTHON_BACKEND.id,
  tags: ['feature', 'sift'],
  sampleContract: classicImageContract,
  sampleBindings: { image: 'original' },
  defaultSampleIds: ['feature-texture'],
  parameters: siftControls,
  parameterBindings: Object.fromEntries(
    siftControls.map(control => [control.id, [{ operationNodeId: 'build-gray', parameterId: control.id }]]),
  ),
  pipeline: {
    id: 'sift-pipeline',
    inputNodeIds: ['original'],
    outputNodeIds: [siftDescriptorsPort.id],
    dataNodes: [
      artifactNode('original', '输入图像', rgba, [view('image', { image: 'original' })]),
      artifactNode(siftGrayPort.id, siftGrayPort.name, siftGrayPort.schema, [view('image', { image: siftGrayPort.id })]),
      artifactNode(siftScaleSpacePort.id, siftScaleSpacePort.name, siftScaleSpacePort.schema, [
        view('sift-stats', { data: siftScaleSpacePort.id }),
        view('backend-image', { image: siftScaleSpacePort.id }, { pngField: 'imageBase64' }),
      ]),
      artifactNode(siftKeypointsPort.id, siftKeypointsPort.name, siftKeypointsPort.schema, [
        view('sift-stats', { data: siftKeypointsPort.id }),
        view('backend-image', { image: siftKeypointsPort.id }, { pngField: 'imageBase64' }),
      ]),
      artifactNode(siftDescriptorsPort.id, siftDescriptorsPort.name, siftDescriptorsPort.schema, [
        view('sift-stats', { data: siftDescriptorsPort.id }),
        view('backend-image', { image: siftDescriptorsPort.id }, { pngField: 'imageBase64' }),
      ]),
    ],
    operationNodes: [
      { id: 'build-gray', operationId: 'sift-grayscale', label: '灰度化' },
      { id: 'build-scale-space', operationId: 'sift-scale-space', label: '高斯与 DoG 尺度空间' },
      { id: 'detect-sift-kp', operationId: 'sift-keypoints', label: '极值筛选与主方向' },
      { id: 'encode-sift-desc', operationId: 'sift-descriptors', label: '128 维梯度描述子' },
    ],
    edges: [
      input('original', 'build-gray', 'image'),
      output('build-gray', siftGrayPort.id),
      input(siftGrayPort.id, 'build-scale-space', siftGrayPort.id),
      output('build-scale-space', siftScaleSpacePort.id),
      input(siftScaleSpacePort.id, 'detect-sift-kp', siftScaleSpacePort.id),
      output('detect-sift-kp', siftKeypointsPort.id),
      input(siftKeypointsPort.id, 'encode-sift-desc', siftKeypointsPort.id),
      output('encode-sift-desc', siftDescriptorsPort.id),
    ],
    stages: [],
  },
  presentation: { comparisonLabel: '原图与 128 维 SIFT 描述子' },
}
