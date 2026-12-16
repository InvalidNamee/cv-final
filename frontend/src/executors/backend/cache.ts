import { classifyImage, type ClassificationParams, type ClassificationResult } from '../../api/classification'
import { PYTHON_BACKEND } from './spec'
import { detectImage, type DetectionParams, type DetectionResult } from '../../api/detection'
import { segmentImage, type SegmentationParams, type SegmentationResult } from '../../api/segmentation'
import { extractSift, matchImages, type MatchingMode, type MatchingParams, type MatchingResult, type SiftParams, type SiftResult } from '../../api/matching'
import { onAnyCacheCleared } from '../../core/data/experimentCache'

const MAX_ENTRIES = 24
const CACHE_EXPIRED_ERROR = '后端会话缓存已过期，请点击「运行全部」重新执行'

interface CacheEntry<T> {
  algorithmId: string
  promise: Promise<T>
  value?: T
}

const blobIds = new WeakMap<Blob, number>()
let nextBlobId = 1

function blobId(blob: Blob): number {
  let id = blobIds.get(blob)
  if (id === undefined) {
    id = nextBlobId++
    blobIds.set(blob, id)
  }
  return id
}

function canonicalParams(params: Record<string, unknown>): string {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify(entries)
}

const matchCache = new Map<string, CacheEntry<MatchingResult>>()
const siftCache = new Map<string, CacheEntry<SiftResult>>()
const classifyCache = new Map<string, CacheEntry<ClassificationResult>>()
const detectionCache = new Map<string, CacheEntry<DetectionResult>>()
const segmentationCache = new Map<string, CacheEntry<SegmentationResult>>()

function touch<T>(cache: Map<string, CacheEntry<T>>, key: string, entry: CacheEntry<T>) {
  cache.delete(key)
  cache.set(key, entry)
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

export function matchingSessionKey(mode: MatchingMode, imageA: Blob, imageB: Blob, params: MatchingParams): string {
  return `match:${mode}:${blobId(imageA)}:${blobId(imageB)}:${canonicalParams(params as unknown as Record<string, unknown>)}`
}

export function siftSessionKey(image: Blob, params: SiftParams): string {
  return `sift:${blobId(image)}:${canonicalParams(params as unknown as Record<string, unknown>)}`
}

export function classificationSessionKey(modelId: string, image: Blob, params: ClassificationParams): string {
  return `classify:${modelId}:${blobId(image)}:${canonicalParams(params as unknown as Record<string, unknown>)}`
}

interface ModelCatalog {
  methods: { id: string; weightSha256: string | null; weightReady: boolean; availableDevices: string[] }[]
  mpsFallbackEnabled: boolean
}

function modelVersions() {
  const versions = new Map<string, string>()
  function configure(catalog?: ModelCatalog) {
    versions.clear()
    for (const method of catalog?.methods ?? []) {
      versions.set(method.id, JSON.stringify([
        PYTHON_BACKEND.version, method.weightSha256, method.weightReady,
        method.availableDevices, catalog?.mpsFallbackEnabled,
      ]))
    }
  }
  function version(id: string, base: string) {
    return base + ':' + (versions.get(id) ?? 'unknown')
  }
  return { configure, version }
}

export const { configure: configureDetectionCache, version: detectionVersion } = modelVersions()
export const { configure: configureSegmentationCache, version: segmentationVersion } = modelVersions()

export function detectionSessionKey(algorithm: string, image: Blob, params: DetectionParams): string {
  return `detect:${detectionVersion(algorithm, algorithm)}:${blobId(image)}:${canonicalParams(params)}`
}

export function segmentationSessionKey(algorithm: string, image: Blob, params: SegmentationParams): string {
  return `segment:${segmentationVersion(algorithm, algorithm)}:${blobId(image)}:${canonicalParams(params)}`
}

export async function detectionImageDigest(image: Blob): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', await image.arrayBuffer())
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    // 无摘要能力时只复用同一 Blob，避免等长图片误配。
    return 'blob:' + blobId(image)
  }
}

async function cachedRequest<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  algorithmId: string,
  run: () => Promise<T>,
  signal?: AbortSignal,
): Promise<{ key: string; result: T }> {
  const existing = cache.get(key)
  if (existing) {
    touch(cache, key, existing)
    if (existing.value !== undefined) {
      signal?.throwIfAborted()
      return { key, result: existing.value }
    }
    const result = await existing.promise
    signal?.throwIfAborted()
    return { key, result }
  }

  signal?.throwIfAborted()
  let pending: Promise<T>
  try {
    pending = Promise.resolve(run())
  } catch (cause) {
    pending = Promise.reject(cause)
  }
  const entry: CacheEntry<T> = {
    algorithmId,
    promise: pending.then(
      value => {
        entry.value = value
        return value
      },
      cause => {
        if (cache.get(key) === entry) cache.delete(key)
        throw cause
      },
    ),
  }
  touch(cache, key, entry)
  const result = await entry.promise
  signal?.throwIfAborted()
  return { key, result }
}

export function fetchCachedMatch(
  mode: MatchingMode,
  imageA: Blob,
  imageB: Blob,
  params: MatchingParams,
  signal?: AbortSignal,
) {
  const key = matchingSessionKey(mode, imageA, imageB, params)
  return cachedRequest(matchCache, key, 'feature-' + mode, () => matchImages(mode, imageA, imageB, params, signal), signal)
}

export function getCachedMatch(key: string): MatchingResult {
  const entry = matchCache.get(key)
  if (!entry || entry.value === undefined) throw new Error(CACHE_EXPIRED_ERROR)
  touch(matchCache, key, entry)
  return entry.value
}

export function fetchCachedSift(image: Blob, params: SiftParams, signal?: AbortSignal) {
  const key = siftSessionKey(image, params)
  return cachedRequest(siftCache, key, 'sift', () => extractSift(image, params, signal), signal)
}

export function getCachedSift(key: string): SiftResult {
  const entry = siftCache.get(key)
  if (!entry || entry.value === undefined) throw new Error(CACHE_EXPIRED_ERROR)
  touch(siftCache, key, entry)
  return entry.value
}

export function fetchCachedClassify(
  modelId: string,
  image: Blob,
  params: ClassificationParams,
  signal?: AbortSignal,
) {
  const key = classificationSessionKey(modelId, image, params)
  return cachedRequest(classifyCache, key, modelId, () => classifyImage(modelId, image, params, signal), signal)
}

export function getCachedClassify(key: string): ClassificationResult {
  const entry = classifyCache.get(key)
  if (!entry || entry.value === undefined) throw new Error(CACHE_EXPIRED_ERROR)
  touch(classifyCache, key, entry)
  return entry.value
}

export function fetchCachedDetection(
  algorithm: string,
  image: Blob,
  params: DetectionParams,
  signal?: AbortSignal,
) {
  const key = detectionSessionKey(algorithm, image, params)
  return cachedRequest(detectionCache, key, algorithm, () => detectImage(algorithm, image, params, signal), signal)
}

export function getCachedDetection(key: string): DetectionResult {
  const entry = detectionCache.get(key)
  if (!entry || entry.value === undefined) throw new Error(CACHE_EXPIRED_ERROR)
  touch(detectionCache, key, entry)
  return entry.value
}

export function fetchCachedSegmentation(
  algorithm: string,
  image: Blob,
  params: SegmentationParams,
  signal?: AbortSignal,
) {
  const key = segmentationSessionKey(algorithm, image, params)
  return cachedRequest(segmentationCache, key, algorithm, () => segmentImage(algorithm, image, params, signal), signal)
}

export function getCachedSegmentation(key: string): SegmentationResult {
  const entry = segmentationCache.get(key)
  if (!entry || entry.value === undefined) throw new Error(CACHE_EXPIRED_ERROR)
  touch(segmentationCache, key, entry)
  return entry.value
}

export function clearBackendCache(algorithmIds?: readonly string[]) {
  if (!algorithmIds) {
    matchCache.clear()
    siftCache.clear()
    classifyCache.clear()
    detectionCache.clear()
    segmentationCache.clear()
    return
  }
  const targets = new Set(algorithmIds)
  for (const [key, entry] of matchCache) if (targets.has(entry.algorithmId)) matchCache.delete(key)
  for (const [key, entry] of siftCache) if (targets.has(entry.algorithmId)) siftCache.delete(key)
  for (const [key, entry] of classifyCache) if (targets.has(entry.algorithmId)) classifyCache.delete(key)
  for (const [key, entry] of detectionCache) if (targets.has(entry.algorithmId)) detectionCache.delete(key)
  for (const [key, entry] of segmentationCache) if (targets.has(entry.algorithmId)) segmentationCache.delete(key)
}

onAnyCacheCleared(ids => clearBackendCache(ids))
