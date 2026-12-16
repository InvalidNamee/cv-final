import { localJson } from './local'
import type { FeatureSummary, Device } from './detection'
import type { Sample } from '../samples/definitions/samples'

export type SegmentationParams = Record<string, number | string>

export interface SegmentClass {
  index: number
  label: string
  labelZh: string
  color: number[]
  pixelCount: number
  share: number
}

export interface ProbePoint {
  x: number
  y: number
  gray: number
  threshold: number
  foreground: boolean
}

export interface GrayArtifact {
  imageBase64: string
  histogram?: { edges: number[]; counts: number[] }
  stats: { min: number; max: number; mean: number; std: number }
}

export interface ThresholdSourceArtifact {
  mode: 'fixed' | 'otsu' | 'adaptive'
  kind: 'fixed' | 'otsu' | 'adaptive'
  threshold?: number
  candidates?: { threshold: number; variance: number }[]
  varianceAtThreshold?: number | null
  blockSize?: number
  offsetC?: number
  localMeanMin?: number
  localMeanMax?: number
  thresholdMin?: number
  thresholdMax?: number
  mismatchPixels?: number
  thresholdMapBase64?: string
  pixelDataBase64?: string
}

export interface MaskArtifact {
  imageBase64: string
  foregroundShare: number
  probes: ProbePoint[]
}

export interface BinaryResultPayload {
  probeSource?: ThresholdSourceArtifact
  kind: 'binary'
  originalPreviewBase64: string
  maskBase64: string
  overlayBase64: string
  foregroundShare: number
  backgroundShare: number
  probes: ProbePoint[]
  width: number
  height: number
  previewWidth: number
  previewHeight: number
  previewScale: number
}

export interface ScatterPayload {
  points: { x: number; y: number; blue: number; cluster: number }[]
  centers: { index: number; x: number; y: number; blue: number }[]
  axes: string[]
}

export interface ClusterCenter {
  displayColor: number[]
  index: number
  color: number[]
  pixelCount: number
  share: number
}

export interface ClusterResultPayload {
  kind: 'clusters'
  pseudocolorBase64: string
  originalPreviewBase64: string
  regionImageBase64: string
  centers: ClusterCenter[]
  width: number
  height: number
  previewWidth: number
  previewHeight: number
  previewScale: number
}

export interface RegionResultPayload {
  kind: 'regions'
  originalPreviewBase64: string
  boundaryOverlayBase64: string
  regionImageBase64: string
  regionCount: number
  boundaryPixels: number
  width: number
  height: number
  previewWidth: number
  previewHeight: number
  previewScale: number
}

export interface SemanticResultPayload {
  kind: 'semantic'
  classes: SegmentClass[]
  palette: number[][]
  originalPreviewBase64: string
  fullMaskBase64: string
  classMasks: Record<string, string>
  edgesBase64: string
  indexMapBase64: string
  foregroundShare: number
  allBackground: boolean
  width: number
  height: number
  previewWidth: number
  previewHeight: number
  message: string | null
}

export type SegmentationOutputPayload =
  | BinaryResultPayload
  | ClusterResultPayload
  | RegionResultPayload
  | SemanticResultPayload

export interface BinaryArtifact {
  imageBase64: string
  otsuThreshold: number
  foregroundShare: number
}

export interface OpenedArtifact {
  imageBase64: string
  kernelSize: number
  foregroundShare: number
}

export interface DistanceArtifact {
  imageBase64: string
  maxDistance: number
}

export interface SeedsArtifact {
  imageBase64: string
  count: number
  ratio: number
}

export interface BackgroundArtifact {
  imageBase64: string
  iterations: number
}

export interface UnknownArtifact {
  imageBase64: string
  share: number
}

export interface MarkersArtifact {
  imageBase64: string
  count: number
  note: string
}

export interface SegmentationArtifacts {
  gray?: GrayArtifact
  source?: ThresholdSourceArtifact
  mask?: MaskArtifact
  semantic?: SemanticResultPayload
  result?: BinaryResultPayload
  samples?: { pixelCount: number; sampleCount: number; scatter: ScatterPayload; imageBase64: string }
  clusters?: { compactness: number; centers: ClusterCenter[]; labelsBase64: string; pseudocolorBase64: string; iterationsMax: number }
  regions?: ClusterResultPayload
  boundary?: RegionResultPayload
  binary?: BinaryArtifact
  opened?: OpenedArtifact
  distance?: DistanceArtifact
  seeds?: SeedsArtifact
  background?: BackgroundArtifact
  unknown?: UnknownArtifact
  markers?: MarkersArtifact
  preprocess?: {
    tensorShape: number[]; resizedShape: number[]; mean: number[]; std: number[]
    channelStats: Record<'R' | 'G' | 'B', { min: number; max: number; mean: number; std: number }>
    imageBase64: string; sourceWidth: number; sourceHeight: number
  }
  backbone?: { stages: FeatureSummary[] }
  aspp?: { branches: FeatureSummary[]; atrousRates: number[] }
  projection?: FeatureSummary
  gate?: FeatureSummary
  highScores?: FeatureSummary
  lowScores?: FeatureSummary
  fusion?: FeatureSummary
  logits?: {
    shape: number[]
    topClasses: (SegmentClass & { score: number })[]
    classCount: number
    categories: string[]
  }
  edge?: { edgesBase64: string }
}

export interface SegmentationResult {
  algorithm: string
  name: string
  family: string
  group: 'traditional' | 'deep'
  paradigm: 'traditional' | 'deep'
  labelSpace: string
  backend: Device
  deviceFallback: string | null
  params: SegmentationParams
  input: { width: number; height: number }
  classes: SegmentClass[]
  foregroundShare: number
  allBackground: boolean
  message: string | null
  artifacts: SegmentationArtifacts
  timingMs: { decodeMs: number; preprocessMs: number; inferenceMs: number; postprocessMs: number; totalMs: number }
}

export interface SegmentationMethod {
  id: string
  name: string
  group: 'traditional' | 'deep'
  family: string
  description: string
  paradigm: 'traditional' | 'deep'
  labelSpace: string
  parameterCount: number | null
  stages: { id: string; label: string }[]
  dependencyReady: boolean
  availableDevices: Device[]
  weightReady: boolean
  weightPath: string | null
  weightFilename: string | null
  weightSha256: string | null
  weightUrl: string | null
  defaultParams: SegmentationParams
  supportedParams: Record<string, { type: 'number' | 'integer' | 'select'; min?: number; max?: number; options?: string[] }>
}

export interface SegmentationCatalog {
  runtimeAvailable: boolean
  availableDevices: Device[]
  preferredDevice: Device | null
  mpsFallbackEnabled: boolean
  modelDir: string
  methods: SegmentationMethod[]
}

export function segmentationModels(signal?: AbortSignal) {
  return localJson<SegmentationCatalog>('/api/segmentation/models', { signal })
}

type SampleRow = {
  url: string
  filename: string
  description: string
  objects: { label: string; labelZh: string }[]
}

export async function segmentationSamples(signal?: AbortSignal): Promise<Sample[]> {
  const rows = await localJson<SampleRow[]>('/api/segmentation/samples', { signal })
  return rows.map(sample => ({
    id: sample.filename, name: sample.description, type: 'image', url: sample.url,
    purpose: '包含 ' + sample.objects.map(object => object.labelZh).join('、'),
  }))
}

export function segmentImage(algorithm: string, image: Blob, params: SegmentationParams, signal?: AbortSignal) {
  const body = new FormData()
  body.append('image', image, 'segmentation-input')
  body.append('algorithm', algorithm)
  body.append('params', JSON.stringify(params))
  return localJson<SegmentationResult>('/api/segmentation', { method: 'POST', body, signal })
}

export function modelPreparation(method: SegmentationMethod) {
  return method.paradigm === 'traditional'
    ? '无需额外权重；传统方法使用 OpenCV'
    : `uv run --no-sync python -m segmentation.prepare_models --models ${method.id}`
}
