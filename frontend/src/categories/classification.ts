import { classicImageContract } from '../algorithms/shared/classicImage'
import { defineCategory } from '../core/schema/sample'
import { classificationGroups } from '../operations/backend/classification'

export const classificationCategory = defineCategory({
  id: 'image-classification', name: '图像分类', semanticTags: ['classification'],
  sampleContract: classicImageContract, demoSampleIds: ['moving-shapes'],
  groups: classificationGroups.map(group => ({
    id: group.id, name: group.name, algorithmIds: group.models.map(model => model.id),
  })),
})
