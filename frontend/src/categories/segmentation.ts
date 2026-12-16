import { defineCategory } from '../core/schema/sample'
import { classicImageContract } from '../algorithms/shared/classicImage'
import { segmentationGroups } from '../algorithms/segmentation'

export const segmentationCategory = defineCategory({
  id: 'image-segmentation',
  name: '图像分割',
  semanticTags: ['segmentation'],
  sampleContract: classicImageContract,
  demoSampleIds: ['moving-shapes'],
  groups: segmentationGroups.map(group => ({
    id: group.id, name: group.name, algorithmIds: group.algorithmIds,
  })),
})
