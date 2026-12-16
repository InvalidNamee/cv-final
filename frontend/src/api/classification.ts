import { localJson } from './local'
import type { Sample } from '../samples/definitions/samples'

export type Device = 'cpu' | 'mps' | 'cuda'
export type ModelGroup = 'traditional' | 'classic-cnn' | 'modern'
export interface ClassificationParams {
  topK: number
  includeFeatureMaps?: boolean
  includeGradCam?: boolean
  targetClassIndex?: number
}

type Stage = { id: string; label: string; layerName: string }
type Category = { classIndex: number; label: string; labelZh: string }

export interface ClassificationModel {
  id: string
  name: string
  description: string
  family: string
  group: ModelGroup
  paradigm: 'traditional' | 'deep'
  labelSpace: 'imagenette-10' | 'imagenet-1k'
  availableDevices: Device[]
  classes?: Category[]
  weightReady: boolean
  weightPath: string
  weightSha256: string | null
  weightFilename: string
  weights: string
  inputSize: number
  parameterCount: number | null
  featureCount?: number
  valAccuracy?: number | null
  stages: Stage[]
  defaultParams: ClassificationParams
  supportedParams: Record<string, { type: string; min?: number; max?: number }>
}

export interface ModelCatalog {
  runtimeAvailable: boolean
  availableDevices: Device[]
  mpsFallbackEnabled: boolean
  preferredDevice: Device | null
  modelDir: string
  models: ClassificationModel[]
}

type Distribution = { min: number; max: number; mean: number; std: number }
type ChannelStats = Record<'R' | 'G' | 'B', Distribution>
export type Prediction = Category & { logit: number; score: number }
export type FeatureMapNode = Stage & {
  shape: number[]
  activationSummary: Distribution & { activeRatio: number }
  meanMapBase64: string
  topChannelsBase64: string
  topChannelIndices: number[]
}

export interface GradCam {
  method: 'grad-cam'
  layerName: string
  targetClassIndex: number
  targetLabel: string
  targetLabelZh: string
  heatmapBase64: string
  overlayBase64: string
}

export interface TraditionalArtifacts {
  resizedImageBase64: string
  grayImageBase64?: string
  imageBase64: string
  histograms: Record<string, number[]>
  keypointCount?: number
  summary?: { mean: number; l2Norm: number }
  decisionScores: (Category & { value: number })[]
  decisionPath: { node: number; feature: string; value: number; threshold: number; wentLeft: boolean }[] | null
}

export interface ClassificationResult {
  algorithm: string
  name: string
  family: string
  weights: string
  group: ModelGroup
  paradigm: ClassificationModel['paradigm']
  labelSpace: ClassificationModel['labelSpace']
  backend: Device
  deviceFallback?: string | null
  params: Omit<ClassificationParams, 'targetClassIndex'> & { targetClassIndex?: number | null }
  input: { width: number; height: number }
  predictions: Prediction[]
  timingMs: { decodeMs: number; preprocessMs: number; inferenceMs: number; explainMs: number; totalMs: number }
  preprocessing: { cropImageBase64: string; tensorShape: number[]; mean: number[]; std: number[];
    rawStats: ChannelStats; normalizedStats: ChannelStats } | null
  featureMaps: {
    stages: FeatureMapNode[]
    detailNodes?: Record<string, FeatureMapNode>
    residualInputs?: Record<string, FeatureMapNode & { sequenceShape: number[] }>
    globalFeature: {
      layerName: string
      shape: number[]
      l2Norm: number
      mean: number
      std: number
      activeRatio: number
      activationBins?: number[]
      histRange?: [number, number]
    }
  } | null
  gradCam: GradCam | null
  traditionalArtifacts: TraditionalArtifacts | null
}

export function classificationModels(signal?: AbortSignal) {
  return localJson<ModelCatalog>('/api/classify/models', { signal })
}

export async function classificationSamples(signal?: AbortSignal): Promise<Sample[]> {
  const rows = await localJson<{ url: string; filename: string; description: string; referenceClass: { label: string } }[]>(
    '/api/classify/samples', { signal },
  )
  return rows.map(sample => ({ id: sample.filename, name: sample.description, type: 'image',
    url: sample.url, purpose: `参考类别 ${sample.referenceClass.label}` }))
}

export function classifyImage(algorithm: string, image: Blob, params: ClassificationParams, signal?: AbortSignal) {
  const body = new FormData()
  body.append('image', image, 'classification-input')
  body.append('algorithm', algorithm)
  body.append('params', JSON.stringify(params))
  return localJson<ClassificationResult>('/api/classify', { method: 'POST', body, signal })
}

export function modelPreparation(model: ClassificationModel) {
  return model.paradigm === 'traditional'
    ? 'uv run --no-sync python -m classification.prepare_traditional'
    : `uv run --no-sync python -m classification.prepare_models --models ${model.id}`
}
