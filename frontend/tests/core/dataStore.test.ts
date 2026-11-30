import { expect, test, vi } from 'vitest'
import { createDataStore } from '../../src/core/data/store'
import { scalar } from '../fixtures/runtime'

test('同一运行共享数据及预览，不同运行各自持有载荷', async () => {
  const urls = { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }
  const store = createDataStore(urls)
  const sample = store.createOwner('sample')
  const first = store.createOwner('run')
  const second = store.createOwner('run')
  const cleanup = vi.fn()
  const data = { schema: scalar, value: 5, dispose: cleanup }
  const input = store.put(sample, { schema: scalar, value: 3 })
  const result = store.put(first, data)
  const another = store.put(second, { schema: scalar, value: 9 })
  expect(store.read(result)).toBe(data)
  expect(store.read(another).value).toBe(9)
  const render = vi.fn(() => ({ blob: new Blob(), schema: { type: 'png' } }))
  const [preview, samePreview] = await Promise.all([store.preview(result, 'image', render), store.preview(result, 'image', render)])
  expect(samePreview).toBe(preview)
  expect(render).toHaveBeenCalledOnce()
  expect(store.read(preview!).schema.type).toBe('png')
  expect(store.read(result).schema.type).toBe('scalar')
  store.release(first)
  store.release(first)
  expect(cleanup).toHaveBeenCalledOnce()
  expect(urls.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
  expect(() => store.read(result)).toThrow('引用不可用')
  expect(store.read(input).value).toBe(3)
  expect(store.read(another).value).toBe(9)
})

test('正在使用的资源延迟清理，关闭期间完成的预览不会生成 URL', async () => {
  const urls = { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }
  const store = createDataStore(urls)
  const owner = store.createOwner('run')
  const cleanup = vi.fn()
  const ref = store.put(owner, { schema: scalar, value: 4, dispose: cleanup })
  const use = store.hold(owner)
  let ready!: () => void
  const preview = store.preview(ref, 'image', () => new Promise(resolve => {
    ready = () => resolve({ blob: new Blob(), schema: { type: 'png' } })
  }))
  await Promise.resolve()
  store.release(owner)
  expect(store.read(ref).value).toBe(4)
  expect(cleanup).not.toHaveBeenCalled()
  ready()
  await expect(preview).resolves.toBeUndefined()
  use()
  use()
  expect(cleanup).toHaveBeenCalledOnce()
  expect(urls.createObjectURL).not.toHaveBeenCalled()
})
