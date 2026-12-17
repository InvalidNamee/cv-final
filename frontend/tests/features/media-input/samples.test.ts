import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { CATEGORY_DEMO_IDS, categorySamples, SAMPLES } from '../../../src/samples/definitions/samples'

test('内置图像样例登记并随项目提供', () => {
  const ids = SAMPLES.map(sample => sample.id)
  expect(ids).toContain('feature-texture')
  expect(ids).toContain('basic-detail')
  expect(ids).toContain('classic-coins')
  for (const sample of SAMPLES) {
    expect(existsSync(resolve('public', sample.url.slice(1))), sample.url).toBe(true)
    if (sample.type === 'video') {
      expect(existsSync(resolve('public', sample.poster.slice(1))), sample.poster).toBe(true)
    }
  }

  const manifest = JSON.parse(readFileSync(resolve('public/samples/manifest.json'), 'utf-8')) as Array<{
    id: string
    filename: string
    source: string
    license: string
  }>
  expect(manifest.map(item => item.id).sort()).toEqual([...ids].sort())
  for (const entry of manifest) {
    expect(entry.source).toBeTruthy()
    expect(entry.license).toBeTruthy()
    expect(existsSync(resolve('public/samples', entry.filename)), entry.filename).toBe(true)
  }
})

test('示例按category明确过滤，配置优先且不混入其他demo', () => {
  for (const [id, ids] of Object.entries(CATEGORY_DEMO_IDS)) {
    expect(categorySamples(id).map(sample => sample.id).sort()).toEqual([...ids].sort())
  }
  expect(categorySamples('unknown')).toEqual([])
  expect(categorySamples('edge-detection', ['feature-texture']).map(sample => sample.id)).toEqual(['feature-texture'])
})
