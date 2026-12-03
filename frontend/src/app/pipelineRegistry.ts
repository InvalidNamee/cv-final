import type { Component } from 'vue'
import { classicCategory, classicExperiments } from '../algorithms/classicExperiments'
import { createPipelineRegistry, type RegistryConfig } from '../core/pipeline/registry'
import { openCvExecutor } from '../executors/opencv/operations'
import { openCvOperations } from '../operations/opencv/definitions'
import ImageRenderer from '../workspace/ImageRenderer.vue'
import NumberParameter from '../workspace/NumberParameter.vue'
import CannyPrinciple from '../workspace/CannyPrinciple.vue'
import NumericArtifact from '../workspace/NumericArtifact.vue'
import PixelEvidence from '../workspace/PixelEvidence.vue'
import type { ConstraintSpec, Sample } from '../core/schema/sample'

function imageLimits(sample: Sample, constraint: ConstraintSpec) {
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

const artifactSchemas = ['image', 'gradient', 'kernel', 'series', 'keypoints', 'labels'].map(type => ({ type }))
const numericViews = {
  matrix: '数值矩阵', heatmap: '权重热力图', 'pixel-grid': '局部像素栅格', 'pixel-row': '行灰度曲线',
  histogram: '灰度直方图', 'gray-table': '灰度数值表', 'gray-curve': '灰度曲线', 'gray-match': '灰度匹配图', keypoints: '候选坐标对照',
}
const evidenceViews = { convolution: '邻域乘加', 'fast-ring': '16 点圆周', 'point-trace': '局部计算证据' }

export const pipelineRegistrations: RegistryConfig<Component> = {
  algorithms: classicExperiments,
  categories: [classicCategory],
  operations: openCvOperations,
  executors: [openCvExecutor],
  renderers: [{
    definition: { id: 'image', name: '图像预览', supportedSchemas: [{ type: 'image' }, { type: 'gradient' }], component: 'ImageRenderer' },
    component: ImageRenderer,
  }, ...Object.entries(numericViews).map(([id, name]) => ({
    definition: { id, name, supportedSchemas: artifactSchemas, component: 'NumericArtifact' },
    component: NumericArtifact,
  })), ...Object.entries(evidenceViews).map(([id, name]) => ({
    definition: { id, name, supportedSchemas: artifactSchemas, component: 'PixelEvidence' },
    component: PixelEvidence,
  }))],
  controls: [{ id: 'number', component: NumberParameter }],
  explainers: ['suppress', 'threshold', 'hysteresis'].map(id => ({ id, component: CannyPrinciple })),
  sampleConstraints: { 'image-limits': imageLimits },
}

export const pipelineRegistry = createPipelineRegistry<Component>(pipelineRegistrations)
