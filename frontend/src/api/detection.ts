import { localJson } from './local'
import type { Sample } from '../samples/definitions/samples'

export type Device = 'cpu' | 'mps' | 'cuda'
export type DetectionGroup = 'traditional' | 'deep'
export type DetectionParams = Record<string, number | string>

export interface DetectionBox {
  box: [number, number, number, number]
  classIndex: number
  label: string
  labelZh: string
  score: number
}

export interface FeatureSummary {
  id: string
  label: string
  layerName: string
  shape: number[]
  activationSummary: { min: number; max: number; mean: number; std: number; activeRatio: number }
  meanMapBase64: string
  topChannelsBase64: string
  topChannelIndices: number[]
}

export interface PyramidArtifact {
  levels: { scale: number; width: number; height: number; windows: number; candidates: number }[]
  workScale: number
  workWidth: number
  workHeight: number
  windowSize: number[]
  scaleStep: number
  maxLevels: number
  imageBase64: string
}

export interface WindowsArtifact {
  total: number
  candidates: number
  winStride: number
  windowSize: number[]
  blockStride: number
  imageBase64: string | null
  shownWindows: number
}

export interface HogArtifact {
  box?: number[]
  score?: number
  descriptorLength?: number
  blockCount?: number
  mean?: number
  l2Norm?: number
  histogram?: number[]
  binLabels?: string[]
  windowImageBase64?: string
  skipped?: boolean
  reason?: string
}

export interface ScoresArtifact {
  threshold: number
  candidateCount: number
  positiveCount: number
  histogram: { edges: number[]; counts: number[] }
  topScores: number[]
}

export interface NmsArtifact {
  keptIndices?: number[]
  before: number
  after: number
  iouThreshold: number
  scoreThreshold?: number
  beforeImageBase64: string
  afterImageBase64: string
}

export interface OverlayArtifact {
  imageBase64: string
  width: number
  height: number
  previewWidth: number
  previewHeight: number
  previewScale: number
  boxes: number[][]
  total?: number
  shown?: number
}

export interface SegmentationArtifact {
  imageBase64: string
  regionCount: number
  strategy: string
  preset: { sigma: number; kValues: number[]; imageSpaces: string[]; strategies: string[] }
  initial: { k: number; minSize: number }
  workScale: number
}

export interface MergeArtifact {
  candidateTotal: number
  strategy: string
  strategies: string[]
  kValues: number[]
  imageSpaces: string[]
}

export interface CandidateSummary {
  total: number
  shown: number
  boxes: number[][]
}

export interface CandidatesArtifact extends CandidateSummary {
  imageBase64: string
  maxCandidates: number
  previewWidth: number
  previewHeight: number
}

export interface FasterPreprocessArtifact {
  tensorShape: number[]
  resizedShape: number[]
  mean: number[]
  std: number[]
  channelStats: Record<'R' | 'G' | 'B', { min: number; max: number; mean: number; std: number }>
  minSize: number
  maxSize: number
  imageBase64?: string
}

export interface YoloPreprocessArtifact {
  scale: number
  pad: [number, number]
  inputShape: number[]
  imageBase64: string
}

export interface FeatureSetArtifact {
  stages: FeatureSummary[]
  residualStages?: number
}

export interface FpnArtifact {
  levels: FeatureSummary[]
  outputChannels: number
  resize: { minSize: number; maxSize: number }
}

export interface RpnArtifact {
  proposalCount: number
  anchorCount: number
  anchorsPerLocation: number[]
  anchorSizes: number[][]
  anchorAspectRatios: number[][]
  scoreThreshold: number
  nmsThreshold: number
  postNmsTopN: number
  preNmsTopN: number
  topObjectness: number[]
  imageBase64: string
  boxes: number[][]
}

export interface RoiArtifact {
  pooledShape: number[]
  proposalCount: number
  spatialSize: number[]
  channels: number
  summary: FeatureSummary
  headFeature: FeatureSummary
}

export interface ClsArtifact {
  proposalCount: number
  classCount: number
  topScores: { proposalIndex: number; classIndex: number; label: string; labelZh: string; score: number }[]
  positiveCount: number
  positiveRatio: number
}

export interface RegArtifact {
  proposalCount: number
  stats: { meanAbs: number; maxAbs: number; decodedField: string }
  sources?: ClsArtifact['topScores']
  sample: number[][]
}

export interface HeadsArtifact {
  scales: {
    id: string
    stride: number
    grid: number[]
    anchors: number
    meanScore: number
    maxScore: number
    aboveThreshold: number
    boxDistances: number[]
  }[]
  classes: number
  anchorFree: boolean
  area: Record<string, number>
}

export interface DetectionArtifacts {
  pyramid?: PyramidArtifact
  windows?: WindowsArtifact
  hog?: HogArtifact
  scores?: ScoresArtifact
  nms?: NmsArtifact
  overlay?: OverlayArtifact
  segmentation?: SegmentationArtifact
  merge?: MergeArtifact
  candidates?: CandidatesArtifact
  preprocess?: FasterPreprocessArtifact | YoloPreprocessArtifact
  backbone?: FeatureSetArtifact
  fpn?: FpnArtifact
  rpn?: RpnArtifact
  roi?: RoiArtifact
  cls?: ClsArtifact
  reg?: RegArtifact
  topDown?: FeatureSetArtifact
  bottomUp?: FeatureSetArtifact
  heads?: HeadsArtifact
}

export interface DetectionResult {
  algorithm: string
  name: string
  family: string
  group: DetectionGroup
  paradigm: 'traditional' | 'deep'
  labelSpace: string
  backend: Device
  deviceFallback: string | null
  params: DetectionParams
  input: { width: number; height: number }
  detections: DetectionBox[]
  detectionCount: number
  candidates: CandidateSummary | null
  empty: boolean
  message: string | null
  artifacts: DetectionArtifacts
  timingMs: { decodeMs: number; preprocessMs: number; inferenceMs: number; postprocessMs: number; totalMs: number }
}

export interface DetectionMethod {
  id: string
  name: string
  group: DetectionGroup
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
  defaultParams: DetectionParams
  supportedParams: Record<string, { type: 'number' | 'integer' | 'select'; min?: number; max?: number; step?: number; options?: string[] }>
}

export interface DetectionCatalog {
  runtimeAvailable: boolean
  yoloAvailable: boolean
  selectiveSearchAvailable: boolean
  availableDevices: Device[]
  preferredDevice: Device | null
  mpsFallbackEnabled: boolean
  modelDir: string
  methods: DetectionMethod[]
}

export function detectionModels(signal?: AbortSignal) {
  return localJson<DetectionCatalog>('/api/detection/models', { signal })
}

type DetectionSampleRow = {
  url: string
  filename: string
  description: string
  objects: { label: string; labelZh: string }[]
}

export async function detectionSamples(signal?: AbortSignal): Promise<Sample[]> {
  const rows = await localJson<DetectionSampleRow[]>('/api/detection/samples', { signal })
  return rows.map(sample => ({
    id: sample.filename, name: sample.description, type: 'image', url: sample.url,
    purpose: '包含 ' + sample.objects.map(object => object.labelZh).join('、'),
  }))
}

export function detectImage(algorithm: string, image: Blob, params: DetectionParams, signal?: AbortSignal) {
  const body = new FormData()
  body.append('image', image, 'detection-input')
  body.append('algorithm', algorithm)
  body.append('params', JSON.stringify(params))
  return localJson<DetectionResult>('/api/detection', { method: 'POST', body, signal })
}

export function modelPreparation(method: DetectionMethod) {
  return method.paradigm === 'traditional'
    ? '无需额外权重；OpenCV contrib 随 detection 依赖安装'
    : `uv run --no-sync python -m detection.prepare_models --models ${method.id}`
}
