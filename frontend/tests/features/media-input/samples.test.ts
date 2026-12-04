import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { CATEGORY_DEMO_IDS, categorySamples, SAMPLES } from '../../../src/features/media-input/samples'

test('内置图像样例登记并随项目提供', () => {
  const ids = SAMPLES.map(sample => sample.id)
  expect(ids).toContain('feature-texture')
  expect(ids).toContain('basic-detail')
  for (const sample of SAMPLES.filter(item => item.url.endsWith('.png'))) {
    expect(existsSync(resolve('public', sample.url.slice(1))), sample.url).toBe(true)
  }
  for (const sample of SAMPLES.filter(item => item.type === 'video')) {
    expect(existsSync(resolve('public', sample.poster!.slice(1)))).toBe(true)
  }
})

test('示例按category明确过滤，配置优先且不混入其他demo', () => {
  for (const [id, ids] of Object.entries(CATEGORY_DEMO_IDS)) {
    expect(categorySamples(id).map(sample => sample.id).sort()).toEqual([...ids].sort())
  }
  expect(categorySamples('unknown')).toEqual([])
  expect(categorySamples('edge-detection', ['feature-texture']).map(sample => sample.id)).toEqual(['feature-texture'])
})
