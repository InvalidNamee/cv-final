import { defineCategory, type Category } from '../core/schema/sample'
import { classicImageContract } from '../algorithms/shared/classicImage'

export const featureCategory: Category = defineCategory({
  id: 'feature-extraction',
  demoSampleIds: ['feature-texture', 'canny-shapes', 'moving-shapes'],
  name: '特征提取与匹配',
  sampleContract: {
    ...classicImageContract,
    inputs: ['image', 'imageA', 'imageB'].map(name => ({
      ...classicImageContract.inputs[0], name, required: false, minCount: 0,
    })),
  },
  semanticTags: ['feature-extraction', 'representation'],
  groups: [
    {
      id: 'corners-local',
      name: '角点与局部特征',
      algorithmIds: ['harris', 'fast-corners', 'sift', 'orb'],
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
    {
      id: 'matching-stitching',
      name: '特征匹配与拼接',
      algorithmIds: ['feature-match', 'feature-stitch'],
    },
  ],
})
