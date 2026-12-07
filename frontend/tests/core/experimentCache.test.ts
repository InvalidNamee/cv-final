/** @vitest-environment node */
import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import { cacheGeneration, cacheInventory, cachePrefix, clearExperimentCaches, ClearedExperiment, currentKey, currentPrefix, generationKey, onCacheCleared, scopedCacheKey, writeExperiment } from '../../src/core/data/experimentCache'
import { createExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { migrateExperimentData } from '../../src/core/data/experimentMigration'
import { createRunJournal, type SavedRun } from '../../src/core/execution/runJournal'
import { legacyMedia } from '../fixtures/legacyMedia'

const artifact = (length: number) => ({ kind: 'opencv-mat', bytes: new Uint8Array(length), rows: 1, cols: length, type: 0, schema: { type: 'matrix' } })
const db = () => createExperimentDatabase('experiment-cache:' + crypto.randomUUID())
function state(id: string, algorithmId: string, sampleId: string, createdAt: number): SavedRun {
  return { id, algorithmId, sampleId, algorithmVersion: '1', executorId: 'cpu', executorLabel: '浏览器 CPU', categoryId: 'A',
    sampleName: '旧素材', createdAt, tabId: 'old', status: 'partial', parameters: { low: 80 }, operationParameters: {},
    inputs: [], outputs: [], inputArtifacts: { input: 'shared-input' }, parameterLabels: {}, operationLabels: {},
    steps: [{ operationId: 'conv', label: '卷积', startedAt: 1, status: 'succeeded', views: [], artifacts: { output: 'shared-computed' } }] }
}

test('作用域区分实验、版本、环境和分类，同算法跨分类使用一个清理代次', async () => {
  const database = db()
  const keys = ['A', 'B'].flatMap(category => ['1', '2'].flatMap(version => ['cpu', 'other'].map(environment =>
    currentKey('canny', category, 'sample', version, environment))))
  expect(new Set(keys).size).toBe(8)
  await database.write([...keys.map(key => [key, {}] as const), [currentKey('canny-other', 'A', 'sample', '1', 'cpu'), {}]])
  await clearExperimentCaches(database, ['canny'])
  expect(await database.entries(currentPrefix('canny'))).toEqual([])
  expect(await database.entries(currentPrefix('canny-other'))).toHaveLength(1)
  expect(await cacheGeneration(database, 'canny')).toBe(1)
  await database.close()
})

test('只清理所选实验，保护其他实验、共享产物、用户缩略图和应用设置', async () => {
  const database = db()
  const keep = [
    ['user-sample:v2:user', { lastUsedAt: 100, resources: [{ artifactId: 'blob:input' }], thumbnailArtifactId: 'thumbnail:user' }],
    ['artifact:blob:input', { kind: 'blob', blob: new Blob(['input']), schema: { type: 'image' } }],
    ['artifact:thumbnail:user', { kind: 'blob', blob: new Blob(['preview']), schema: { type: 'image' } }],
    ['category-selected:A', 'user'], ['app:theme', 'dark'],
  ] as const
  await database.write([...keep, [scopedCacheKey('A', 0, 'one'), { output: 'only-A', shared: 'shared' }],
    [scopedCacheKey('B', 0, 'one'), { output: 'only-B', shared: 'shared' }],
    ['artifact:only-A', artifact(16)], ['artifact:only-B', artifact(32)], ['artifact:shared', artifact(8)]])
  expect(await cacheInventory(database)).toEqual([{ algorithmId: 'A', entries: 1, bytes: 24 }, { algorithmId: 'B', entries: 1, bytes: 40 }])
  const listener = vi.fn(), unrelated = vi.fn()
  const stop = onCacheCleared(database, listener), other = db(), stopOther = onCacheCleared(other, unrelated)
  await clearExperimentCaches(database, ['A', 'A'])
  expect(listener).toHaveBeenCalledOnce()
  expect(unrelated).not.toHaveBeenCalled()
  expect(await database.entries(cachePrefix('A'))).toEqual([])
  expect(await database.entries(cachePrefix('B'))).toHaveLength(1)
  expect(await database.read('artifact:only-A')).toBeUndefined()
  expect(await database.read('artifact:shared')).toEqual(artifact(8))
  for (const [key, value] of keep) expect(await database.read(key)).toEqual(value)
  await clearExperimentCaches(database, ['A'])
  for (const [key, value] of keep) expect(await database.read(key)).toEqual(value)
  expect(await cacheGeneration(database, 'A')).toBe(2)
  stop(); stopOther(); await database.close(); await other.close()
})

test('两个数据库连接的迟到提交不能复活已清理实验，新代次仍可正常重算', async () => {
  const database = db(), second = createExperimentDatabase(database.name)
  const before = await cacheGeneration(second, 'A')
  await clearExperimentCaches(database, ['A'])
  await expect(writeExperiment(second, 'A', before, [[scopedCacheKey('A', before, 'late'), { output: 'late' }], ['artifact:late', artifact(4)]])).rejects.toBeInstanceOf(ClearedExperiment)
  expect(await database.read('artifact:late')).toBeUndefined()
  await writeExperiment(second, 'B', 0, [[scopedCacheKey('B', 0, 'good'), { output: 'B' }]])
  await writeExperiment(second, 'A', 1, [[scopedCacheKey('A', 1, 'new'), { output: 'A' }]])
  expect(await database.entries(cachePrefix('A'))).toHaveLength(1)
  expect(await database.entries(cachePrefix('B'))).toHaveLength(1)
  await database.close(); await second.close()
})

test('无法识别的旧命名空间与循环元信息不阻塞其他实验的统计和清理', async () => {
  const database = db()
  const metadata: { artifactId: string; self?: unknown } = { artifactId: 'shared' }
  metadata.self = metadata
  await database.write([['cache:v2:%invalid:old', metadata], [scopedCacheKey('A', 0, 'one'), { output: 'A' }],
    ['artifact:shared', artifact(8)], ['artifact:A', artifact(16)]])
  expect(await cacheInventory(database)).toEqual([{ algorithmId: 'A', entries: 1, bytes: 16 }])
  await clearExperimentCaches(database, ['A'])
  expect(await database.read('cache:v2:%invalid:old')).toBeDefined()
  expect(await database.read('artifact:shared')).toBeDefined()
  expect(await database.read('artifact:A')).toBeUndefined()
  await database.close()
})

test('较早运行迟到保存时不覆盖同一作用域更新的当前状态', async () => {
  const database = db(), key = currentKey('A', 'category', 'image', '1', 'cpu')
  await writeExperiment(database, 'A', 0, [[key, { createdAt: 20, parameters: { low: 90 } }]])
  await writeExperiment(database, 'A', 0, [[key, { createdAt: 10, parameters: { low: 30 } }]])
  expect(await database.read(key)).toEqual({ createdAt: 20, parameters: { low: 90 } })
  await database.close()
})

test('旧夹具迁移合并素材并选择最新兼容状态，清理A不回退命中旧索引', async () => {
  const database = db()
  const a = legacyMedia('old-A', '旧图A', { source: 'local-file' }, 'shared-input')
  const duplicate = legacyMedia('old-B', '旧图B', { source: 'local-file' }, 'shared-input')
  const frame1 = legacyMedia('frame1', '甲帧', { source: 'video-frame', sourceName: '甲', time: 1 }, 'same-frame')
  const frame2 = legacyMedia('frame2', '乙帧', { source: 'video-frame', sourceName: '乙', time: 1 }, 'same-frame')
  const demo = legacyMedia('demo', 'Demo', { source: 'asset', asset: 'canny-shapes' })
  const broken = legacyMedia('broken', '损坏图')
  const older = state('older', 'A', a.sample.id, 10), latest = state('latest', 'A', duplicate.sample.id, 20)
  const b = state('B-run', 'B', frame1.sample.id, 30)
  await database.write([a.entry, frame1.entry, demo.entry,
    ['category-sample:A:old-A', a.sample], ['category-sample:A:old-B', duplicate.sample],
    ['sample:frame1', frame1.sample], ['sample:frame2', frame2.sample], ['sample:demo', demo.sample], ['sample:broken', broken.sample],
    ['category-selected:A', duplicate.sample.id], ['category-selected:B', frame1.sample.id],
    ['history:older', older], ['history:latest', latest], ['history:B', b],
    ['cache:legacy', { output: 'shared-computed' }], ['cache:unidentified', { output: 'unknown' }],
    ['artifact:shared-computed', artifact(4)]])
  await migrateExperimentData(database)
  const rows = await database.list<SavedRun>(currentPrefix('A'))
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ id: 'latest', parameters: { low: 80 } })
  expect(await database.list('user-sample:v2:')).toHaveLength(4)
  expect(await database.list('demo-sample:v2:')).toHaveLength(1)
  expect(await database.read('category-selected:A')).toBe(rows[0].sampleId)
  expect(await database.read('category-sample:A:old-A')).toBeUndefined()
  expect(await database.read('sample:broken')).toEqual(broken.sample)
  expect(await database.read('cache:unidentified')).toEqual({ output: 'unknown' })
  expect(await database.list('history:')).toEqual([])
  expect(await database.read('experiment-migration:v2')).toMatchObject({ version: 2 })
  await clearExperimentCaches(database, ['A'])
  await migrateExperimentData(database)
  expect(await database.list(currentPrefix('A'))).toEqual([])
  expect(await database.list(cachePrefix('A'))).toEqual([])
  expect(await database.list(cachePrefix('B'))).toHaveLength(1)
  expect(await database.read('artifact:shared-computed')).toBeDefined()
  await database.close()
})

test('迁移暂停期间清理A，继续批次也不会回填A；失败批次保留旧记录以便重试', async () => {
  const database = db(), sample = legacyMedia('input', '输入')
  const saved = state('legacy', 'A', sample.sample.id, 10)
  await database.write([sample.entry, ['sample:input', sample.sample], ['history:legacy', saved], ['cache:old', { output: 'shared-computed' }]])
  const original = database.entries
  let resume!: () => void
  const entered = new Promise<void>(resolve => {
    database.entries = async <T>(prefix: string) => {
      const rows = await original<T>(prefix)
      if (prefix === 'history:') { resolve(); await new Promise<void>(done => { resume = done }) }
      return rows
    }
  })
  const migration = migrateExperimentData(database)
  await entered
  await clearExperimentCaches(database, ['A'])
  resume(); await migration
  expect(await database.read(generationKey('A'))).toBe(1)
  expect(await database.list(currentPrefix('A'))).toEqual([])
  expect(await database.list(cachePrefix('A'))).toEqual([])
  expect(await database.list('user-sample:v2:')).toHaveLength(1)
  database.entries = original
  await database.write([['history:B', state('B', 'B', sample.sample.id, 20)]])
  const atomic = database.atomic
  const fail = vi.spyOn(database, 'atomic').mockImplementation(action => atomic(records => {
    const deletion = records.delete.bind(records)
    records.delete = key => { const request = deletion(key); if (key === 'history:B') records.transaction.abort(); return request }
    return action(records)
  }))
  await expect(migrateExperimentData(database)).rejects.toThrow()
  expect(await database.read('history:B')).toBeDefined()
  expect(await database.list(currentPrefix('B'))).toEqual([])
  fail.mockRestore()
  await migrateExperimentData(database)
  expect(await database.list(currentPrefix('B'))).toHaveLength(1)
  expect(await database.read('history:B')).toBeUndefined()
  await database.close()
})

test('迁移完成后再次读取或调用 journal.list 不发起写事务，拒写状态下不误报异常', async () => {
  const database = db()
  const valid = legacyMedia('valid', '有效旧图')
  const broken = legacyMedia('broken', '坏引用旧图')
  await database.write([
    valid.entry,
    ['category-sample:A:valid', valid.sample],
    ['sample:broken', broken.sample],
    ['category-selected:A', valid.sample.id],
    ['history:A', state('A-run', 'A', valid.sample.id, 10)],
    ['cache:unidentified', { output: 'unknown' }],
  ])
  await migrateExperimentData(database)
  const marker = await database.read<{ version: number; completedAt: number }>('experiment-migration:v2')
  expect(marker).toMatchObject({ version: 2 })

  const onIssue = vi.fn()
  const codec = { encode: vi.fn(), decode: vi.fn() }
  const journal = createRunJournal(database, codec, onIssue)
  const atomicSpy = vi.spyOn(database, 'atomic').mockRejectedValue(new Error('只读存储'))
  const mutateSpy = vi.spyOn(database, 'mutate').mockRejectedValue(new Error('只读存储'))
  const writeSpy = vi.spyOn(database, 'write').mockRejectedValue(new Error('只读存储'))

  const runs = await journal.list('A')
  expect(runs).toHaveLength(1)
  expect(runs[0].id).toBe('A-run')
  expect(onIssue).not.toHaveBeenCalled()
  expect(atomicSpy).not.toHaveBeenCalled()
  expect(mutateSpy).not.toHaveBeenCalled()
  expect(writeSpy).not.toHaveBeenCalled()
  expect(await database.read('experiment-migration:v2')).toEqual(marker)

  await database.close()
})
