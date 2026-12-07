/** @vitest-environment node */
import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import { createExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { createCategorySamples } from '../../src/samples/storage/categorySamples'
import { canonicalSampleId, createUserSamples, migrateUserSamples, saveUserSample } from '../../src/samples/storage/userSamples'
import { legacyMedia } from '../fixtures/legacyMedia'

test('用户图片按内容去重并全局共享，分类最近选择各自独立', async () => {
  const db = createExperimentDatabase('global-media:' + crypto.randomUUID())
  const a = legacyMedia('a', '第一张', { source: 'local-file' }, 'same-content')
  const b = legacyMedia('b', '重复图', { source: 'local-file' }, 'same-content')
  const c = legacyMedia('c', '其他图')
  const first = await createCategorySamples(db, 'A').save(Promise.resolve({ sample: a.sample, entries: [[...a.entry]] }))
  const duplicate = await createCategorySamples(db, 'B').save(Promise.resolve({ sample: b.sample, entries: [[...b.entry]] }))
  expect(first.id).toBe(duplicate.id)
  const other = await createCategorySamples(db, 'A').save(Promise.resolve({ sample: c.sample, entries: [[...c.entry]] }))
  expect((await createCategorySamples(db, 'A').get())?.sample.id).toBe(other.id)
  expect((await createCategorySamples(db, 'B').get())?.sample.id).toBe(first.id)
  expect(await createUserSamples(db).list()).toHaveLength(2)
  await db.close()
})

test('最近使用仅显式成功选择更新时间，排序同时间稳定', async () => {
  const db = createExperimentDatabase('recent-media:' + crypto.randomUUID())
  const a = legacyMedia('a', 'A'), b = legacyMedia('b', 'B')
  const first = await saveUserSample(db, a.sample, [a.entry], 10)
  const second = await saveUserSample(db, b.sample, [b.entry], 20)
  const library = createUserSamples(db)
  expect((await library.list()).map(item => item.id)).toEqual([second.id, first.id])
  expect((await library.get(first.id)).sample.lastUsedAt).toBe(10)
  await createCategorySamples(db, 'A').remember(first.id)
  expect((await library.list())[0].id).toBe(first.id)
  await expect(library.touch('missing')).rejects.toThrow('不可用')
  expect((await library.list())[0].id).toBe(first.id)
  await db.close()
})

test('帧的画面相同但来源或时间不同仍保留来源语义，demo不混入用户库', async () => {
  const db = createExperimentDatabase('frame-media:' + crypto.randomUUID())
  const all = [
    legacyMedia('a', '视频甲 · 1s', { source: 'video-frame', sourceName: '视频甲', time: 1 }, 'same-frame'),
    legacyMedia('b', '视频乙 · 1s', { source: 'video-frame', sourceName: '视频乙', time: 1 }, 'same-frame'),
    legacyMedia('c', '视频甲 · 2s', { source: 'video-frame', sourceName: '视频甲', time: 2 }, 'same-frame'),
    legacyMedia('demo', '示例帧', { source: 'video-frame', asset: 'moving-shapes', time: 1 }, 'demo-frame'),
  ]
  const ids: string[] = []
  for (const entry of all) ids.push((await saveUserSample(db, entry.sample, [entry.entry], 10)).id)
  expect(new Set(ids).size).toBe(4)
  const library = createUserSamples(db)
  expect(await library.list()).toHaveLength(3)
  expect((await library.get(ids[3])).sample.resources[0].metadata.time).toBe(1)
  await db.close()
})

test('迁移分类素材重写ID与指针，重复迁移不复制，未知来源保守保留', async () => {
  const db = createExperimentDatabase('migration-media:' + crypto.randomUUID())
  const a = legacyMedia('old-A', '旧图A', { source: 'local-file' }, 'shared')
  const b = legacyMedia('old-B', '旧图B', { source: 'local-file' }, 'shared')
  const unknown = legacyMedia('unknown', '未知', { asset: 'unrecognized' })
  const broken = legacyMedia('broken', '损坏引用')
  await db.write([a.entry, b.entry, unknown.entry,
    ['category-sample:A:' + a.sample.id, a.sample], ['sample:' + b.sample.id, b.sample],
    ['category-sample:B:' + b.sample.id, b.sample], ['sample:unknown', unknown.sample], ['sample:broken', broken.sample],
    ['category-selected:A', a.sample.id], ['category-selected:B', b.sample.id],
    ['history:older', { sampleId: a.sample.id, createdAt: 10 }], ['history:newer', { sampleId: b.sample.id, createdAt: 20 }],
  ])
  const mapping = await migrateUserSamples(db)
  expect(mapping[a.sample.id]).toBe(mapping[b.sample.id])
  expect(await canonicalSampleId(db, a.sample.id)).toBe(mapping[a.sample.id])
  expect(await db.read('category-selected:A')).toBe(mapping[a.sample.id])
  expect(await db.read('category-selected:B')).toBe(mapping[b.sample.id])
  const items = await createUserSamples(db).list()
  expect(items).toHaveLength(3)
  expect(items.find(item => item.id === mapping[a.sample.id])?.lastUsedAt).toBe(20)
  expect(await createUserSamples(db).list()).toHaveLength(3)
  await expect(createUserSamples(db).get(mapping.broken)).rejects.toThrow('不可用')
  expect((await createUserSamples(db).get(mapping[a.sample.id])).resources[0].blob.size).toBeGreaterThan(0)
  await db.close()
})

test('迁移写入失败时保留旧数据，重试可以完成', async () => {
  const db = createExperimentDatabase('migration-retry:' + crypto.randomUUID())
  const fixture = legacyMedia('old', '旧图')
  await db.write([fixture.entry, ['category-sample:A:old', fixture.sample], ['category-selected:A', 'old']])
  const atomic = vi.spyOn(db, 'atomic').mockRejectedValueOnce(new Error('空间不足'))
  await expect(migrateUserSamples(db)).rejects.toThrow('空间不足')
  expect(await db.read('category-sample:A:old')).toEqual(fixture.sample)
  expect(await db.read('category-selected:A')).toBe('old')
  atomic.mockRestore()
  const mapping = await migrateUserSamples(db)
  expect(await db.read('category-selected:A')).toBe(mapping.old)
  expect(await createUserSamples(db).list()).toHaveLength(1)
  await db.close()
})
