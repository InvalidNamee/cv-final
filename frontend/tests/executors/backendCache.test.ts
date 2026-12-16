import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import * as classificationApi from '../../src/api/classification'
import * as matchingApi from '../../src/api/matching'
import {
  clearBackendCache,
  fetchCachedClassify,
  fetchCachedMatch,
  getCachedClassify,
  getCachedMatch,
} from '../../src/executors/backend/cache'

const blob = (name: string) => new Blob([name], { type: 'image/png' })

beforeEach(() => { clearBackendCache() })
afterEach(() => { vi.restoreAllMocks(); clearBackendCache() })

test('同输入与参数下的多次调用复用同一会话缓存，更换参数或素材后失效重算', async () => {
  const classifySpy = vi.spyOn(classificationApi, 'classifyImage').mockResolvedValue({ algorithm: 'resnet18' } as never)
  const imageA = blob('cat')
  const imageB = blob('dog')

  const first = await fetchCachedClassify('resnet18', imageA, { topK: 5, includeFeatureMaps: true, includeGradCam: true })
  const second = await fetchCachedClassify('resnet18', imageA, { includeGradCam: true, includeFeatureMaps: true, topK: 5 })
  expect(first.key).toBe(second.key)
  expect(getCachedClassify(first.key)).toBe(first.result)
  expect(classifySpy).toHaveBeenCalledTimes(1)

  await fetchCachedClassify('resnet18', imageA, { topK: 3, includeFeatureMaps: true, includeGradCam: true })
  await fetchCachedClassify('resnet18', imageB, { topK: 5, includeFeatureMaps: true, includeGradCam: true })
  expect(classifySpy).toHaveBeenCalledTimes(3)
})

test('拼接复用相同的有序双图，更换任一幅或交换顺序都需重新请求', async () => {
  const match = vi.spyOn(matchingApi, 'matchImages').mockResolvedValue({ backend: 'cpu' } as matchingApi.MatchingResult)
  const a = blob('A'), b = blob('B'), c = blob('C')
  const params: matchingApi.MatchingParams = {
    detector: 'sift', ratioThreshold: 0.75, ransacThreshold: 4, maxMatches: 60, blendMode: 'average',
  }
  const stitch = (left: Blob, right: Blob) => fetchCachedMatch('stitch', left, right, params)
  const initial = await stitch(a, b)
  expect((await stitch(a, b)).key).toBe(initial.key)
  for (const [left, right] of [[c, b], [a, c], [b, a]]) {
    expect((await stitch(left, right)).key).not.toBe(initial.key)
  }
  expect(match).toHaveBeenCalledTimes(4)
})

test('双图匹配会话缓存合并并发请求，并在失败、取消或清理后立即淘汰', async () => {
  const a = blob('left')
  const b = blob('right')
  let resolveCall!: (value: matchingApi.MatchingResult) => void
  const pending = new Promise<matchingApi.MatchingResult>(resolve => { resolveCall = resolve })
  const matchSpy = vi.spyOn(matchingApi, 'matchImages')
    .mockReturnValueOnce(pending)
    .mockRejectedValueOnce(new Error('422 匹配不足'))
    .mockResolvedValueOnce({ backend: 'cpu' } as never)

  const p1 = fetchCachedMatch('match', a, b, { detector: 'sift', ratioThreshold: 0.75, ransacThreshold: 4, maxMatches: 60 })
  const p2 = fetchCachedMatch('match', a, b, { detector: 'sift', ratioThreshold: 0.75, ransacThreshold: 4, maxMatches: 60 })
  expect(matchSpy).toHaveBeenCalledTimes(1)
  resolveCall({ backend: 'cpu' } as never)
  const [r1, r2] = await Promise.all([p1, p2])
  expect(r1.key).toBe(r2.key)
  expect(getCachedMatch(r1.key)).toEqual({ backend: 'cpu' })

  await expect(fetchCachedMatch('match', a, b, { detector: 'orb', ratioThreshold: 0.75, ransacThreshold: 4, maxMatches: 60 }))
    .rejects.toThrow('422')
  await expect(fetchCachedMatch('match', a, b, { detector: 'orb', ratioThreshold: 0.75, ransacThreshold: 4, maxMatches: 60 }))
    .resolves.toMatchObject({ result: { backend: 'cpu' } })

  clearBackendCache(['feature-match'])
  expect(() => getCachedMatch(r1.key)).toThrow('后端会话缓存已过期')
})
