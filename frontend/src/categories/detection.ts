import { defineCategory } from '../core/schema/sample'
import { classicImageContract } from '../algorithms/shared/classicImage'
import { detectionGroups } from '../algorithms/detection'

export const detectionCategory = defineCategory({
  id: 'object-detection',
  name: '目标检测',
  semanticTags: ['detection'],
  sampleContract: classicImageContract,
  demoSampleIds: ['moving-shapes'],
  groups: detectionGroups.map(group => ({
    id: group.id, name: group.name, algorithmIds: group.algorithmIds,
  })),
})
