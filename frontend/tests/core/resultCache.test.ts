/** @vitest-environment node */
import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import { blobIdentity } from '../../src/samples/storage/categorySamples'
import { createExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { readCachedOutputs, resultKey } from '../../src/core/execution/resultCache'
import { fixtureRegistry, scalar } from '../fixtures/runtime'

test('复用键区分实际输入字节、端口、执行版本和有效参数', async () => {
  const operation = fixtureRegistry().resolve('branching', 'fixture').sequence[0]
  const implementation = { spec: operation.implementation, cacheable: true, invoke: () => ({}) }
  const source = await blobIdentity(new Blob(['A'], { type: 'image/png' }))
  const other = await blobIdentity(new Blob(['B'], { type: 'image/png' }))
  const key = resultKey(operation, implementation, 'cpu', { source }, { seed: 1, limit: 4 })
  expect(key).toBe(resultKey(operation, implementation, 'cpu', { source }, { limit: 4, seed: 1 }))
  expect(key).toBe(resultKey(operation, implementation, 'cpu', { source: await blobIdentity(new Blob(['A'], { type: 'image/png' })) }, { seed: 1, limit: 4 }))
  expect(key).not.toBe(resultKey(operation, implementation, 'cpu', { source: other }, { seed: 1, limit: 4 }))
  expect(key).not.toBe(resultKey(operation, implementation, 'cpu', { other: source }, { seed: 1, limit: 4 }))
  expect(key).not.toBe(resultKey(operation, implementation, 'cpu', { source }, { seed: 2, limit: 4 }))
  expect(key).not.toBe(resultKey(operation, implementation, 'cpu', { source }, { seed: 1, limit: 5 }))
  expect(key).not.toBe(resultKey(operation, implementation, 'gpu', { source }, { seed: 1, limit: 4 }))
  const updated = { ...operation, implementation: { ...operation.implementation, version: '2' } }
  expect(key).not.toBe(resultKey(updated, implementation, 'cpu', { source }, { seed: 1, limit: 4 }))
  expect(resultKey(operation, { ...implementation, cacheable: false }, 'cpu', { source }, {})).toBeUndefined()
})

test('重开数据库可命中缓存，缺失或损坏的任一输出使整条缓存失效', async () => {
  const name = 'cache:' + crypto.randomUUID()
  const db = createExperimentDatabase(name)
  const blob = new Blob(['A'])
  const decode = vi.fn(async () => ({ schema: scalar, value: blob, dispose: vi.fn() }))
  const expected = new Map(['a', 'b'].map(id => [id, { id, label: id, schema: scalar, renderers: [] }]))
  const artifact = { schema: scalar, kind: 'blob', blob }
  await db.write([['one', { a: 'first', b: 'second' }], ['artifact:first', artifact], ['artifact:second', artifact]])
  await db.close()
  const next = createExperimentDatabase(name)
  expect((await readCachedOutputs(next, 'one', expected, decode))?.ids).toEqual({ a: 'first', b: 'second' })
  await next.write([['one', { a: 'first', b: 'missing' }]])
  expect(await readCachedOutputs(next, 'one', expected, decode)).toBeUndefined()
  expect((await decode.mock.results.at(-1)?.value)?.dispose).toHaveBeenCalledOnce()
  await next.write([['one', { a: 'first', b: 'second' }], ['artifact:second', { schema: { type: 'other' } }]])
  expect(await readCachedOutputs(next, 'one', expected, decode)).toBeUndefined()
  await next.close()
})
