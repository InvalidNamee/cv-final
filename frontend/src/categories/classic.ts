import { defineCategory, type Category } from '../core/schema/sample'
import { classicExperiments } from '../algorithms/classicExperiments'
import { classicImageContract } from '../algorithms/classicImage'

export const classicCategory: Category = defineCategory({
  // 保留原类别 ID，使已有素材仍可恢复。
  id: 'edge-detection',
  demoSampleIds: ['canny-shapes', 'moving-shapes', 'shapes-low-contrast'],
  name: '经典图像处理',
  sampleContract: classicImageContract,
  semanticTags: ['classic', 'edge-detection'],
  groups: [{
    id: 'classic',
    name: '经典图像处理',
    algorithmIds: classicExperiments.map(item => item.id),
  }],
})
