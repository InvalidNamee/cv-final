import { expect, test, vi } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { createDataStore } from '../../src/core/data/store'
import { useSampleStore } from '../../src/stores/sample-store'

test('sample-store loads first image demo when no persisted category sample exists', async () => {
  const store = createDataStore()
  const algorithm = pipelineRegistry.algorithm('harris')
  const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' })
  const originalFetch = globalThis.fetch
  const fetchSpy = vi.fn(async () => ({ ok: true, blob: async () => blob }) as Response)
  globalThis.fetch = fetchSpy as unknown as typeof fetch

  try {
    let applied = 0
    const samples = useSampleStore({
      algorithm,
      categoryId: 'feature-extraction',
      registry: pipelineRegistry,
      store,
      onApplied: () => { applied++ },
    })

    await samples.restoreMedia()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(samples.source.value?.sample.id).toBe('demo:feature-texture')
    expect(samples.source.value?.sample.resources).toHaveLength(1)
    expect(applied).toBe(1)

    samples.dispose()
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('sample-store accepts user selection, releases previous owner, and reports compatibility', () => {
  const store = createDataStore()
  const algorithm = pipelineRegistry.algorithm('canny')
  let accepted = 0
  const samples = useSampleStore({
    algorithm,
    categoryId: 'edge-detection',
    registry: pipelineRegistry,
    store,
    onSampleAccepted: () => { accepted++ },
  })

  samples.selectMedia('image', {
    blob: new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' }),
    label: '测试图',
    metadata: { source: 'upload', width: 64, height: 64 },
  })

  expect(samples.source.value?.sample.name).toBe('测试图')
  expect(samples.sampleIssues.value).toEqual([])
  expect(accepted).toBe(1)

  const oversized = samples.sampleCompatibility({
    id: 'bad',
    name: '大图',
    resources: [{ id: 'image', role: 'image', type: 'image', artifactId: 'a1', metadata: { width: 99999, height: 64, bytes: 100 } }],
    relations: [],
    tags: [],
    metadata: {},
  })
  expect(oversized).toContain('像素')

  samples.dispose()
})
