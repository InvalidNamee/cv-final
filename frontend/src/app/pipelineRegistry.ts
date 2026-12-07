import type { Component } from 'vue'
import { basicExperiments } from '../algorithms/basicExperiments'
import { classicExperiments } from '../algorithms/classicExperiments'
import { featureExperiments } from '../algorithms/featureExperiments'
import { basicCategory } from '../categories/basic'
import { classicCategory } from '../categories/classic'
import { featureCategory } from '../categories/feature'
import { createPipelineRegistry, type RegistryConfig } from '../core/registry/registry'
import { openCvExecutor } from '../executors/opencv/operations'
import { openCvOperations } from '../operations/opencv/definitions'
import ImageRenderer from '../renderers/image/ImageRenderer.vue'
import NumberParameter from '../controls/number/NumberParameter.vue'
import SelectParameter from '../controls/select/SelectParameter.vue'
import CannyPrinciple from '../explainers/canny/CannyPrinciple.vue'
import NumericArtifact from '../renderers/numeric/NumericArtifact.vue'
import PixelEvidence from '../renderers/evidence/PixelEvidence.vue'
import type { ConstraintSpec, SampleMetadata } from '../core/schema/sample'

function imageLimits(sample: SampleMetadata, constraint: ConstraintSpec) {
  const args = constraint.arguments
  for (const { metadata } of sample.resources) {
    const { bytes, width, height } = metadata
    if (typeof args?.maxBytes === 'number' && typeof bytes === 'number' && bytes > args.maxBytes) {
      return '图像文件不得超过 ' + args.maxBytes / (1024 * 1024) + ' MiB'
    }
    const maximum = args?.maxDimension
    if (typeof maximum === 'number' && [width, height].some(side => typeof side === 'number' && side > maximum)) {
      return '图像宽高不得超过 ' + maximum + ' 像素'
    }
  }
  return true
}

const artifactSchemas = ['image', 'gradient', 'kernel', 'matrix', 'series', 'keypoints', 'descriptor', 'labels'].map(type => ({ type }))
const numericViews = {
  heatmap: '权重热力图', 'data-table': '数据表', 'pixel-grid': '局部像素栅格', 'pixel-row': '行灰度曲线',
  histogram: '灰度直方图', 'gray-table': '灰度数值表', 'gray-curve': '灰度曲线', 'gray-match': '灰度匹配图', keypoints: '候选坐标对照',
  'bow-histogram': '词袋直方图',
}
const evidenceViews = {
  convolution: '邻域乘加', 'fast-ring': '16 点圆周', 'point-trace': '局部计算证据',
  median: '中值邻域', integral: '积分矩形', harris: 'Harris 响应', orb: 'ORB 描述子', gabor: 'Gabor 窗口',
}

export const pipelineRegistrations: RegistryConfig<Component> = {
  algorithms: [...classicExperiments, ...basicExperiments, ...featureExperiments],
  categories: [classicCategory, basicCategory, featureCategory],
  operations: openCvOperations,
  executors: [openCvExecutor],
  renderers: [{
    definition: { id: 'image', name: '图像预览', supportedSchemas: [{ type: 'image' }, { type: 'gradient' }], component: 'ImageRenderer' },
    component: ImageRenderer,
  }, {
    definition: { id: 'label-map', name: '标签着色', supportedSchemas: [{ type: 'labels' }], component: 'ImageRenderer' },
    component: ImageRenderer,
  }, ...Object.entries(numericViews).map(([id, name]) => ({
    definition: { id, name, supportedSchemas: artifactSchemas, component: 'NumericArtifact' },
    component: NumericArtifact,
  })), ...Object.entries(evidenceViews).map(([id, name]) => ({
    definition: { id, name, supportedSchemas: artifactSchemas, component: 'PixelEvidence' },
    component: PixelEvidence,
  }))],
  controls: [{ id: 'number', component: NumberParameter }, { id: 'select', component: SelectParameter }],
  explainers: ['suppress', 'threshold', 'hysteresis'].map(id => ({ id, component: CannyPrinciple })),
  sampleConstraints: { 'image-limits': imageLimits },
}

export const pipelineRegistry = createPipelineRegistry<Component>(pipelineRegistrations)
