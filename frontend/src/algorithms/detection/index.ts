import { slidingWindowAlgorithm } from './slidingWindow'
import { selectiveSearchAlgorithm } from './selectiveSearch'
import { fasterRcnnAlgorithm } from './fasterRcnn'
import { yolov8nAlgorithm } from './yolov8n'
import type { Algorithm } from '../../core/schema/pipeline'

export const detectionExperiments: Algorithm[] = [
  slidingWindowAlgorithm,
  selectiveSearchAlgorithm,
  fasterRcnnAlgorithm,
  yolov8nAlgorithm,
]

export const detectionGroups = [
  {
    id: 'traditional',
    name: '传统检测方法',
    algorithmIds: [slidingWindowAlgorithm.id, selectiveSearchAlgorithm.id],
  },
  {
    id: 'deep',
    name: '深度检测模型',
    algorithmIds: [fasterRcnnAlgorithm.id, yolov8nAlgorithm.id],
  },
]
