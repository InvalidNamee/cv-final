import type { Component } from 'vue'
import { canny, edgeDetectionCategory } from '../algorithms/edge-detection/canny'
import { createPipelineRegistry, type RegistryConfig } from '../core/pipeline/registry'
import { openCvExecutor } from '../executors/opencv/operations'
import { openCvOperations } from '../operations/opencv/definitions'
import ImageRenderer from '../workspace/ImageRenderer.vue'
import NumberParameter from '../workspace/NumberParameter.vue'
import CannyPrinciple from '../workspace/CannyPrinciple.vue'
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

export const pipelineRegistrations: RegistryConfig<Component> = {
  algorithms: [canny],
  categories: [edgeDetectionCategory],
  operations: openCvOperations,
  executors: [openCvExecutor],
  renderers: [{
    definition: { id: 'image', name: '图像预览', supportedSchemas: [{ type: 'image' }, { type: 'gradient' }], component: 'ImageRenderer' },
    component: ImageRenderer,
  }],
  controls: [{ id: 'number', component: NumberParameter }],
  explainers: ['suppress', 'threshold', 'hysteresis'].map(id => ({ id, component: CannyPrinciple })),
  sampleConstraints: { 'image-limits': imageLimits },
}

export const pipelineRegistry = createPipelineRegistry<Component>(pipelineRegistrations)
