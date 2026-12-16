import { localJson, localRequest } from './local'

export type MatchingMode = 'match' | 'stitch'
export interface MatchingParams {
  detector: 'sift' | 'orb'
  ratioThreshold: number
  ransacThreshold: number
  maxMatches: number
  blendMode?: 'feather' | 'average'
}

export interface PairSample {
  id: string
  title: string
  description: string
  imageA: string
  imageB: string
  imageAUrl: string
  imageBUrl: string
}

interface KeypointPreview {
  count: number
  imageBase64: string
}

export interface MatchingResult {
  params: MatchingParams
  backend: 'cpu'
  timingMs: Record<string, number>
  keypointsA: KeypointPreview
  keypointsB: KeypointPreview
  rawMatchCount: number
  goodMatchCount: number
  inlierCount: number
  inlierRatio: number
  rawMatchesImageBase64: string
  inliersImageBase64: string
  homography: number[][]
  warpedBImageBase64?: string
  stitchedImageBase64?: string
  stitchedSize?: { width: number; height: number }
}

export function listPairSamples(signal?: AbortSignal) {
  return localJson<PairSample[]>('/api/matching/samples', { signal })
}

export async function fetchPairSample(sample: PairSample, signal?: AbortSignal) {
  const load = async (url: string) => (await localRequest(url, { signal })).blob()
  return Promise.all([load(sample.imageAUrl), load(sample.imageBUrl)])
}

export function matchImages(mode: MatchingMode, imageA: Blob, imageB: Blob, params: MatchingParams, signal?: AbortSignal) {
  const body = new FormData()
  body.append('imageA', imageA, 'image-a')
  body.append('imageB', imageB, 'image-b')
  body.append('params', JSON.stringify(params))
  return localJson<MatchingResult>(`/api/matching/${mode}`, { method: 'POST', body, signal })
}

export interface SiftParams {
  nfeatures: number
  nOctaveLayers: number
  contrastThreshold: number
  edgeThreshold: number
  sigma: number
}

export interface SiftKeypoint {
  x: number
  y: number
  size: number
  angle: number
  response: number
  octave: number
}

export interface SiftResult {
  params: SiftParams
  backend: 'cpu'
  timingMs: Record<string, number>
  grayImageBase64: string
  gaussianPyramidImageBase64: string
  dogPyramidImageBase64: string
  keypointsRichImageBase64: string
  keypointCount: number
  keypoints: SiftKeypoint[]
  descriptorShape: [number, number]
  descriptorsPreview: {
    mean: number
    std: number
    l2NormMean: number
    heatmapImageBase64: string
    rows: number[][]
  }
}

export function extractSift(image: Blob, params: SiftParams, signal?: AbortSignal) {
  const body = new FormData()
  body.append('image', image, 'image')
  body.append('params', JSON.stringify(params))
  return localJson<SiftResult>('/api/matching/sift', { method: 'POST', body, signal })
}
