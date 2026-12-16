import { classificationExperiments } from '../algorithms/classification'
import { classificationCategory } from '../categories/classification'
import { detectionExperiments } from '../algorithms/detection'
import { detectionCategory } from '../categories/detection'
import { segmentationExperiments } from '../algorithms/segmentation'
import { segmentationCategory } from '../categories/segmentation'
import { backendOperations, pythonBackendExecutor } from '../executors/backend/operations'
import { matchingSummary, siftArtifactSchema } from '../operations/backend/matching'
import {
  featureMapSchema,
  globalFeatureSchema,
  gradCamSchema,
  predictionsSchema,
  preprocessingSchema,
  traditionalDecisionSchema,
  traditionalHistogramSchema,
} from '../operations/backend/classification'
import BooleanParameter from '../controls/boolean/BooleanParameter.vue'
import DetectionArtifactRenderer from '../renderers/detection/DetectionArtifactRenderer.vue'
import DetectionPredictionsRenderer from '../renderers/detection/DetectionPredictionsRenderer.vue'
import SegmentationArtifactRenderer from '../renderers/segmentation/SegmentationArtifactRenderer.vue'
import SegmentationResultRenderer from '../renderers/segmentation/SegmentationResultRenderer.vue'
import MatchingArtifactRenderer from '../renderers/matching/MatchingArtifactRenderer.vue'
import SiftArtifactRenderer from '../renderers/matching/SiftArtifactRenderer.vue'
import PredictionsRenderer from '../renderers/classification/PredictionsRenderer.vue'
import PreprocessingStatsRenderer from '../renderers/classification/PreprocessingStatsRenderer.vue'
import FeatureStageRenderer from '../renderers/classification/FeatureStageRenderer.vue'
import GlobalFeatureRenderer from '../renderers/classification/GlobalFeatureRenderer.vue'
import GradCamRenderer from '../renderers/classification/GradCamRenderer.vue'
import TraditionalArtifactRenderer from '../renderers/classification/TraditionalArtifactRenderer.vue'
import type { Component } from 'vue'
import { basicExperiments } from '../algorithms/basic'
import { featureExperiments } from '../algorithms/features'
import { basicCategory } from '../categories/basic'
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
  algorithms: [...basicExperiments, ...featureExperiments, ...classificationExperiments, ...detectionExperiments, ...segmentationExperiments],
  categories: [basicCategory, featureCategory, classificationCategory, detectionCategory, segmentationCategory],
  operations: [...openCvOperations, ...backendOperations],
  executors: [openCvExecutor, pythonBackendExecutor],
  renderers: [{
    definition: { id: 'backend-image', name: '图像预览', supportedSchemas: [featureMapSchema, gradCamSchema, preprocessingSchema, matchingSummary, siftArtifactSchema, traditionalHistogramSchema, { type: 'detection-artifact' }, { type: 'detection-output' }, { type: 'segmentation-artifact' }, { type: 'segmentation-output' }], component: 'ImageRenderer' },
    component: ImageRenderer,
  }, ...([
    ['matching-stats', '矩阵与匹配统计', [matchingSummary], MatchingArtifactRenderer],
    ['sift-stats', 'SIFT 尺度与描述子', [siftArtifactSchema], SiftArtifactRenderer],
    ['classification-predictions', '分类分数', [predictionsSchema], PredictionsRenderer],
    ['classification-preprocessing', '裁剪与统计', [preprocessingSchema], PreprocessingStatsRenderer],
    ['classification-features', '中间层特征', [featureMapSchema], FeatureStageRenderer],
    ['classification-global', '全局特征', [globalFeatureSchema], GlobalFeatureRenderer],
    ['classification-gradcam', '类别归因', [gradCamSchema], GradCamRenderer],
    ['classification-traditional', '特征分布与决策依据', [traditionalHistogramSchema, traditionalDecisionSchema], TraditionalArtifactRenderer],
    ['detection-artifact', '检测中间产物', [{ type: 'detection-artifact' }], DetectionArtifactRenderer],
    ['detection-predictions', '检测结果', [{ type: 'detection-output' }], DetectionPredictionsRenderer],
    ['segmentation-artifact', '分割中间产物', [{ type: 'segmentation-artifact' }], SegmentationArtifactRenderer],
    ['segmentation-result', '分割结果', [{ type: 'segmentation-output' }], SegmentationResultRenderer],
  ] as const).map(([id, name, supportedSchemas, component]) => ({
    definition: { id, name, supportedSchemas, component: component.__name ?? id }, component,
  })), {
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
  controls: [{ id: 'boolean', component: BooleanParameter }, { id: 'number', component: NumberParameter }, { id: 'select', component: SelectParameter }],
  explainers: ['suppress', 'threshold', 'hysteresis'].map(id => ({ id, component: CannyPrinciple })),
  sampleConstraints: { 'image-limits': imageLimits },
}

export const pipelineRegistry = createPipelineRegistry<Component>(pipelineRegistrations)
