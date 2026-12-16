import { thresholdAlgorithm } from './threshold'
import { watershedAlgorithm } from './watershed'
import { colorKmeansAlgorithm } from './colorKmeans'
import { deeplabAlgorithm } from './deeplabV3'
import { lrasppAlgorithm } from './lraspp'
import type { Algorithm } from '../../core/schema/pipeline'

export const segmentationExperiments: Algorithm[] = [
  thresholdAlgorithm,
  watershedAlgorithm,
  colorKmeansAlgorithm,
  deeplabAlgorithm,
  lrasppAlgorithm,
]

export const segmentationGroups = [
  {
    id: 'traditional',
    name: '传统分割方法',
    algorithmIds: [thresholdAlgorithm.id, watershedAlgorithm.id, colorKmeansAlgorithm.id],
  },
  {
    id: 'deep',
    name: '语义分割模型',
    algorithmIds: [deeplabAlgorithm.id, lrasppAlgorithm.id],
  },
]
