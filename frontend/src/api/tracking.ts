import { localJson } from './local'

export type DetectorId = 'yunet' | 'haar'
export type TrackerId = 'bytetrack' | 'sort'

export interface DetectorInfo {
  id: DetectorId
  name: string
  paradigm: 'deep' | 'traditional'
  description: string
  supportsLandmarks: boolean
  weightReady: boolean
  weightPath: string | null
  weightFilename: string | null
  weightSha256: string | null
  prepareCommand: string | null
}

export interface TrackerInfo {
  id: TrackerId
  name: string
  description: string
}

export interface TrackingParams {
  detector: DetectorId
  tracker: TrackerId
  scoreThreshold: number
  lowScoreThreshold: number
  iouThreshold: number
  maxAge: number
  detectInterval: number
}

export interface TrackingCatalog {
  backend: 'cpu'
  availableDevices: string[]
  modelDir: string
  detectors: DetectorInfo[]
  trackers: TrackerInfo[]
  defaultParams: TrackingParams
  supportedParams: Record<string, { type: string; min?: number; max?: number; step?: number; options?: string[] }>
}

export interface TrackingSample {
  filename: string
  title?: string
  description: string
  source: string
  author?: string
  license: string
  durationSec: number
  url: string
}

export interface TrackingTrack {
  trackId: number
  box: [number, number, number, number]
  score: number
  landmarks: [number, number][] | null
  state: 'active' | 'lost'
  age: number
  hits: number
  center: [number, number]
  trail: [number, number][]
}

export interface TrackingFrameResult {
  sessionId: string
  frameIndex: number
  imageSize: { width: number; height: number }
  detector: DetectorId
  tracker: TrackerId
  backend: 'cpu'
  predictedOnly: boolean
  detectionCount: number
  activeTrackCount: number
  totalIds: number
  tracks: TrackingTrack[]
  timingMs: {
    decodeMs: number
    detectMs: number
    trackMs: number
    totalMs: number
  }
}

export interface TrackingSession {
  sessionId: string
  params: TrackingParams
  backend: 'cpu'
}

export function trackingModels(signal?: AbortSignal) {
  return localJson<TrackingCatalog>('/api/tracking/models', { signal })
}

export function trackingSamples(signal?: AbortSignal) {
  return localJson<TrackingSample[]>('/api/tracking/samples', { signal })
}

export function createTrackingSession(params?: Partial<TrackingParams>, signal?: AbortSignal) {
  return localJson<TrackingSession>('/api/tracking/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params ?? {}),
    signal,
  })
}

export function processTrackingFrame(
  sessionId: string,
  frame: Blob,
  params: TrackingParams,
  signal?: AbortSignal,
) {
  const body = new FormData()
  body.append('image', frame, 'frame.jpg')
  body.append('params', JSON.stringify(params))
  return localJson<TrackingFrameResult>(`/api/tracking/sessions/${sessionId}/frame`, {
    method: 'POST',
    body,
    signal,
  })
}

export function resetTrackingSession(sessionId: string) {
  return localJson<{ sessionId: string; reset: boolean }>(`/api/tracking/sessions/${sessionId}/reset`, {
    method: 'POST',
  })
}

export function deleteTrackingSession(sessionId: string, keepalive = false) {
  return fetch(`/api/tracking/sessions/${sessionId}`, {
    method: 'DELETE',
    keepalive,
  }).catch(() => undefined)
}
