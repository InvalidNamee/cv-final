import { defineCategory, type Category } from '../core/schema/sample'
import { classicImageContract } from '../algorithms/classicImage'

export const featureCategory: Category = defineCategory({
  id: 'feature-extraction',
  demoSampleIds: ['feature-texture', 'canny-shapes', 'moving-shapes'],
  name: '特征提取与表示',
  sampleContract: classicImageContract,
  semanticTags: ['feature-extraction', 'representation'],
  groups: [
    {
      id: 'corners-local',
      name: '角点与局部特征',
      algorithmIds: ['harris', 'fast-corners', 'orb'],
    },
    {
      id: 'texture-gradient',
      name: '纹理与梯度',
      algorithmIds: ['gabor-bank'],
    },
    {
      id: 'aggregation-clustering',
      name: '汇聚与聚类',
      algorithmIds: ['bow', 'kmeans', 'feature-fusion'],
    },
  ],
})
