/** @vitest-environment node */

import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { artifactKey, restoreArtifact } from '../../src/core/data/artifacts'
import { createExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { createDataStore } from '../../src/core/data/store'

test('数据库重开后能恢复数据，释放活动引用不删除持久产物', async () => {
  const name = 'test:' + crypto.randomUUID()
  const first = createExperimentDatabase(name)
  const artifact = { schema: { type: 'image' }, kind: 'blob', blob: new Blob(['test']) }
  await first.write([[artifactKey('image'), artifact], ['history:one', { output: 'image' }]])
  await first.close()

  const second = createExperimentDatabase(name)
  const store = createDataStore({ createObjectURL: () => 'blob:test', revokeObjectURL: () => {} })
  const owner = store.createOwner('view')
  const ref = await restoreArtifact(second, store, owner, 'image', saved => ({ schema: saved.schema, value: 42 }))
  await store.preview(ref, 'image', () => ({ schema: artifact.schema, blob: artifact.blob }))
  store.release(owner)
  expect(() => store.read(ref)).toThrow()
  expect(await second.read(artifactKey('image'))).toEqual(artifact)
  expect(await second.list('history:')).toEqual([{ output: 'image' }])
  await second.close()
})

test('事务中途失败会撤回已经安排的写入', async () => {
  const database = createExperimentDatabase('test:' + crypto.randomUUID())
  await database.write([['history:previous', 'previous']])
  await expect(database.write([['history:new', { output: 'missing' }], ['artifact:missing', () => {}]])).rejects.toThrow()
  expect(await database.list('history:')).toEqual(['previous'])
  expect(await database.read('artifact:missing')).toBeUndefined()
  await database.close()
})

test('带键枚举精确区分前缀，混合写删可重复且整体回滚', async () => {
  const database = createExperimentDatabase('atomic:' + crypto.randomUUID())
  await database.write([['cache:A:one', 1], ['cache:AB:one', 2], ['cache:A:two', 3]])
  expect(await database.entries('cache:A:')).toEqual([['cache:A:one', 1], ['cache:A:two', 3]])
  await database.mutate([['cache:A:three', 4]], ['cache:A:one', 'cache:A:one', 'missing'])
  expect(await database.read('cache:A:one')).toBeUndefined()
  expect(await database.read('cache:AB:one')).toBe(2)
  await expect(database.mutate([['broken', () => {}]], ['cache:A:two'])).rejects.toThrow()
  expect(await database.read('cache:A:two')).toBe(3)
  const controller = new AbortController()
  await expect(database.atomic(records => {
    records.delete('cache:A:two')
    records.put(5, 'late')
    controller.abort(new Error('测试中止'))
  }, controller.signal)).rejects.toThrow('测试中止')
  expect(await database.read('late')).toBeUndefined()
  expect(await database.read('cache:A:two')).toBe(3)
  await database.close()
})
