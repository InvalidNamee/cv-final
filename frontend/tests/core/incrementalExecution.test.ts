/** @vitest-environment node */
import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import { type StoredArtifact } from '../../src/core/data/artifacts'
import { createExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { cachePrefix, currentKey, currentPrefix } from '../../src/core/data/experimentCache'
import { createDataStore } from '../../src/core/data/store'
import { createRunJournal } from '../../src/core/execution/runJournal'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import type { OperationCall } from '../../src/core/execution/contracts'
import { testCannyRegistry, imageSample } from '../fixtures/canny'
import { branching, fixtureRegistry, fixtureSample, operations, scalar } from '../fixtures/runtime'

const codec = {
  async encode(data: { schema: { type: string }; value: unknown }) {
    return { kind: 'blob' as const, blob: data.value as Blob, schema: data.schema }
  },
  async decode(data: StoredArtifact) {
    if (data.kind !== 'blob') throw new Error('invalid')
    return { schema: data.schema, value: data.blob }
  },
}

test('Canny 改阈值只重算边缘，刷新和重选旧图后仍命中持久化产物', async () => {
  const name = 'incremental:' + crypto.randomUUID()
  const first = createExperimentDatabase(name)
  const invoke = vi.fn((call: OperationCall) => Object.fromEntries([...call.outputs].map(([port, node]) =>
    [port, { schema: node.schema, value: new Blob([port]) }])))
  const registry = testCannyRegistry(undefined, invoke)
  const plan = registry.resolve('canny', 'opencv-wasm')
  const params = createParameterStore(plan)

  async function run(database: typeof first, content: string) {
    const store = createDataStore()
    const owner = store.createOwner('sample')
    const media = imageSample()
    const schema = plan.data.get('original')!.schema
    const dataRef = store.put(owner, { schema, value: new Blob([content]) })
    const input = { owner, sample: { ...media, resources: [{ ...media.resources[0], schema, dataRef }] } }
    const issue = vi.fn()
    const journal = createRunJournal(database, codec, issue)
    const manager = createRunManager(registry, store, 'opencv-wasm', () => {}, journal)
    const outcome = await manager.start(plan, input, params.snapshot())
    expect(outcome.status).toBe('succeeded')
    expect(outcome.dataInstances.edges.runId).toBe(outcome.id)
    expect((await journal.list('canny')).find(row => row.id === outcome.id)?.status).toBe('succeeded')
    expect(issue).not.toHaveBeenCalled()
    manager.clear()
    store.release(owner)
  }

  await run(first, 'A')
  expect(invoke).toHaveBeenCalledTimes(7)
  params.set('low', 80)
  await run(first, 'A')
  expect(invoke).toHaveBeenCalledTimes(9)
  expect(invoke.mock.calls.slice(-2).map(([call]) => [...call.outputs.keys()])).toEqual([['classes'], ['edges', 'labels']])
  expect(invoke.mock.calls.at(-2)?.[0].parameters.low).toBe(80)
  await run(first, 'B')
  expect(invoke).toHaveBeenCalledTimes(16)
  await first.close()
  const reopened = createExperimentDatabase(name)
  await run(reopened, 'A')
  expect(invoke).toHaveBeenCalledTimes(16)
  await reopened.close()
})

test('分支参数变化只重算该分支及汇合，汇合可读取缓存的另一端口', async () => {
  const database = createExperimentDatabase('branch:' + crypto.randomUUID())
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const sample = fixtureSample(store.put(owner, { value: new Blob(['input']), schema: scalar }))
  const definitions = operations.map(op => op.id === 'repeat' ? {
    ...op, parameters: [{ id: 'scale', label: 'scale', type: 'number', default: 1 }],
  } : op)
  const out = (value: string) => ({ schema: scalar, value: new Blob([value]) })
  const split = vi.fn(() => ({ a: out('a'), b: out('b') }))
  const repeat = vi.fn((call: OperationCall) => ({ output: out(String(call.parameters.scale)) }))
  const join = vi.fn(async (call: OperationCall) => {
    const values = await Promise.all(['left', 'right', 'other'].map(port => (call.read(call.inputs[port]).value as Blob).text()))
    return { result: out(values.join(',')) }
  })
  const registry = fixtureRegistry({ split, repeat, join }, branching, definitions)
  for (const entry of registry.executors.get('fixture')!.implementations) entry.cacheable = true
  const journal = createRunJournal(database, codec, () => {})
  const run = createRunManager(registry, store, 'fixture', () => {}, journal)
  const plan = registry.resolve(branching.id, 'fixture')
  const parameters = createParameterStore(plan)
  await run.start(plan, { sample, owner }, parameters.snapshot())
  parameters.set('scale', 2, 'd-left')
  const second = await run.start(plan, { sample, owner }, parameters.snapshot())
  expect(split).toHaveBeenCalledOnce()
  // 相同输入与参数的两个实例可复用当次计算。
  expect(repeat).toHaveBeenCalledTimes(2)
  expect(join).toHaveBeenCalledTimes(2)
  expect(await (store.read(second.dataInstances.result.dataRef).value as Blob).text()).toBe('2,1,b')
  run.clear()
  store.release(owner)
  await database.close()
})

test('失败和取消覆盖同一作用域的当前快照，不保留历史或可复用索引', async () => {
  const database = createExperimentDatabase('cancel:' + crypto.randomUUID())
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const sample = fixtureSample(store.put(owner, { value: new Blob(['input']), schema: scalar }))
  const out = (value: string) => ({ schema: scalar, value: new Blob([value]) })
  const split = vi.fn(() => ({ a: out('a'), b: out('b') }))
  let entered!: () => void
  let complete!: () => void
  const running = new Promise<void>(resolve => { entered = resolve })
  const repeat = vi.fn<import('../../src/core/execution/contracts').OperationImplementation['invoke']>()
    .mockImplementationOnce(() => { throw new Error('实验失败') })
    .mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve({ output: out('late') })
      entered()
    }))
    .mockImplementation(() => ({ output: out('good') }))
  const registry = fixtureRegistry({ split, repeat, join: () => ({ result: out('ok') }) })
  for (const impl of registry.executors.get('fixture')!.implementations) impl.cacheable = true
  const journal = createRunJournal(database, codec, () => {})
  const manager = createRunManager(registry, store, 'fixture', () => {}, journal)
  const plan = registry.resolve(branching.id, 'fixture')
  const params = createParameterStore(plan).snapshot()

  const failed = await manager.start(plan, { owner, sample }, params)
  expect(failed.status).toBe('failed')
  const failedSnapshot = (await journal.list(plan.algorithm.id))[0]
  expect(failedSnapshot.id).toBe(failed.id)
  expect(failedSnapshot.steps.map(step => [step.status, step.source])).toEqual([['succeeded', 'computed'], ['failed', undefined]])
  expect(failedSnapshot.steps[0].artifacts.a).toBeDefined()
  expect(failedSnapshot.steps[1].error).toContain('实验失败')
  const work = manager.start(plan, { owner, sample }, params)
  await running
  manager.clear()
  complete()
  const cancelled = await work
  expect(cancelled.status).toBe('cancelled')
  expect(await database.list(cachePrefix(plan.algorithm.id))).toEqual([])
  const saved = await journal.list(plan.algorithm.id)
  expect(saved).toHaveLength(1)
  expect(saved[0].id).toBe(cancelled.id)
  expect(saved.some(run => run.id === failed.id)).toBe(false)
  const cancelledRecord = saved[0]
  expect(cancelledRecord.steps.at(-1)?.status).toBe('cancelled')
  expect(cancelledRecord.steps.at(-1)?.artifacts).toEqual({})
  expect(await database.list('history:')).toEqual([])
  await manager.start(plan, { owner, sample }, params)
  expect(split).toHaveBeenCalledTimes(3)
  manager.clear()
  store.release(owner)
  await database.close()
})

test('刷新后未结束的当前状态标为中断，写入失败保留磁盘快照并只展示最新会话状态', async () => {
  const name = 'current-snapshots:' + crypto.randomUUID()
  const database = createExperimentDatabase(name)
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const sample = fixtureSample(store.put(owner, { value: new Blob(['input']), schema: scalar }))
  const out = (value: string) => ({ schema: scalar, value: new Blob([value]) })
  const registry = fixtureRegistry({
    split: () => ({ a: out('a'), b: out('b') }), repeat: () => ({ output: out('repeat') }), join: () => ({ result: out('ok') }),
  })
  const report = vi.fn()
  const journal = createRunJournal(database, codec, report)
  const manager = createRunManager(registry, store, 'fixture', () => {}, journal)
  const plan = registry.resolve(branching.id, 'fixture')
  const params = createParameterStore(plan).snapshot()
  await manager.start(plan, { owner, sample }, params)
  const saved = (await journal.list(branching.id))[0]
  expect(saved.steps.every(step => step.finishedAt! >= step.startedAt)).toBe(true)
  const partial = { ...saved, sampleId: 'reload-sample', id: 'reload', status: 'running', steps: [saved.steps[0]] }
  const other = { ...partial, sampleId: 'other-sample', id: 'other-tab', tabId: 'other' }
  const key = (sampleId: string) => currentKey(saved.algorithmId, saved.categoryId, sampleId, saved.algorithmVersion, saved.executorId)
  await database.write([[key(partial.sampleId), partial], [key(other.sampleId), other]])
  await database.close()

  const reopened = createExperimentDatabase(name)
  const next = createRunJournal(reopened, codec, report)
  const previousLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
  const query = vi.fn().mockResolvedValue({ held: [{ name: 'cv-experiment-run:other-tab' }] })
  try {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const records = await next.list(branching.id)
    expect(records.find(run => run.id === 'reload')).toMatchObject({ status: 'interrupted', steps: [saved.steps[0]] })
    expect(records.find(run => run.id === 'other-tab')?.status).toBe('running')
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { query } })
    expect((await next.list(branching.id)).find(run => run.id === 'other-tab')?.status).toBe('running')
    query.mockResolvedValue({ held: [] })
    expect((await next.list(branching.id)).find(run => run.id === 'other-tab')?.status).toBe('interrupted')
  } finally {
    if (previousLocks) Object.defineProperty(navigator, 'locks', previousLocks)
    else Reflect.deleteProperty(navigator, 'locks')
  }

  const atomic = vi.spyOn(reopened, 'atomic').mockRejectedValue(new Error('空间不足'))
  const retries = createRunManager(registry, store, 'fixture', () => {}, next)
  const latest = await retries.start(plan, { owner, sample }, params)
  expect(latest.status).toBe('succeeded')
  expect(store.read(latest.dataInstances.result.dataRef).value).toBeInstanceOf(Blob)
  expect(report).toHaveBeenCalled()
  expect(await reopened.read(key(saved.sampleId))).toEqual(saved)
  expect(await reopened.list('history:')).toEqual([])
  expect(await reopened.list(currentPrefix(plan.algorithm.id))).toHaveLength(3)
  atomic.mockRestore()
  const visible = (await next.list(branching.id)).filter(run => run.sampleId === saved.sampleId)
  expect(visible).toHaveLength(1)
  expect(visible[0].id).toBe(latest.id)
  retries.clear()
  manager.clear()
  store.release(owner)
  await reopened.close()
})

test('单步缺少前序时不计算，逐步命中持久缓存或推进同一次部分运行', async () => {
  const database = createExperimentDatabase('steps:' + crypto.randomUUID())
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const input = { owner, sample: fixtureSample(store.put(owner, { value: new Blob(['input']), schema: scalar })) }
  const val = (text: string) => ({ schema: scalar, value: new Blob([text]) })
  const split = vi.fn(() => ({ a: val('a'), b: val('b') }))
  const repeat = vi.fn(() => ({ output: val('repeat') }))
  const join = vi.fn(() => ({ result: val('result') }))
  const registry = fixtureRegistry({ split, repeat, join })
  for (const entry of registry.executors.get('fixture')!.implementations) entry.cacheable = true
  const plan = registry.resolve(branching.id, 'fixture')
  const params = createParameterStore(plan).snapshot()
  const journal = createRunJournal(database, codec, () => {})
  const manager = createRunManager(registry, store, 'fixture', () => {}, journal)
  const blocked = await manager.start(plan, input, params, 'a-join')
  expect(blocked).toMatchObject({ status: 'partial', error: expect.stringContaining('请先运行') })
  expect(join).not.toHaveBeenCalled()
  expect(split).not.toHaveBeenCalled()
  const first = await manager.start(plan, input, params, 'z-split')
  expect(first.id).toBe(blocked.id)
  expect(first.status).toBe('partial')
  expect(repeat).not.toHaveBeenCalled()
  expect((await journal.list(branching.id))[0].steps.map(step => step.operationId)).toEqual(['z-split'])
  await manager.start(plan, input, params, 'd-left')
  const complete = await manager.start(plan, input, params)
  expect(complete.id).toBe(first.id)
  expect(complete.status).toBe('succeeded')
  expect(split).toHaveBeenCalledOnce()
  expect(repeat).toHaveBeenCalledOnce()
  expect(join).toHaveBeenCalledOnce()
  manager.clear()

  const restored = await manager.start(plan, input, params, 'a-join')
  expect(restored.status).toBe('succeeded')
  expect(join).toHaveBeenCalledOnce()
  expect((await journal.list(branching.id)).find(row => row.id === restored.id)?.steps.every(step => step.source === 'cached')).toBe(true)
  manager.clear()
  store.release(owner)
  await database.close()
})
