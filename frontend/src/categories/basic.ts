import { defineCategory, type Category } from '../core/schema/sample'
import { classicImageContract } from '../algorithms/shared/classicImage'

export const basicCategory: Category = defineCategory({
  id: 'basic-image-processing',
  demoSampleIds: ['canny-shapes', 'moving-shapes', 'shapes-low-contrast', 'basic-detail', 'feature-texture', 'classic-coins'],
  name: '基础图像处理',
  sampleContract: classicImageContract,
  semanticTags: ['basic', 'image-processing'],
  groups: [
    {
      id: 'representation-normalization',
      name: '表示与归一化',
      algorithmIds: ['color-space', 'gray-normalize', 'geometric-normalize'],
    },
    {
      id: 'smoothing-enhancement',
      name: '平滑与增强',
      algorithmIds: ['gaussian', 'median-filter', 'contrast-adjust', 'histogram-equalization', 'gabor-enhancement'],
    },
    {
      id: 'filtering-edges',
      name: '滤波与边缘',
      algorithmIds: ['preset-convolution', 'edge-derivative', 'canny'],
    },
    {
      id: 'scale-statistics',
      name: '尺度与统计',
      algorithmIds: ['log-dog', 'integral-image', 'connected-components'],
    },
  ],
})
