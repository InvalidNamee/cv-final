import { expect, test, vi } from 'vitest'
import { createDataStore } from '../../src/core/data/store'
import { createRunManager } from '../../src/core/execution/runManager'
import { createParameterStore } from '../../src/core/parameters/parameter-store'
import { createPipelineRegistry } from '../../src/core/registry/registry'
import { branching, fixtureRegistry, fixtureSample, operations, scalar } from '../fixtures/runtime'

function setup() {
  const store = createDataStore()
  const owner = store.createOwner('sample')
  const disposed = vi.fn()
  const ref = store.put(owner, { value: 4, schema: scalar, dispose: disposed })
  return { store, input: { sample: fixtureSample(ref), owner }, ref, disposed }
}
const output = (value: unknown, dispose?: () => void) => ({ value, schema: scalar, dispose })

test('实际执行按具名端口分支和汇合，替换执行实现只需注入注册项', async () => {
  const { store, input, ref } = setup()
  const repeatedInputs: string[] = []
  const split = vi.fn(() => ({ a: output(7), b: output(9) }))
  const registry = fixtureRegistry({
    split,
    repeat: call => {
      repeatedInputs.push(call.inputs.value.id)
      return { output: output(Number(call.read(call.inputs.value).value) * 2) }
    },
    join: call => {
      const values = ['left', 'right', 'other'].map(port => Number(call.read(call.inputs[port]).value))
      return { result: output(values.reduce((a, b) => a + b, 0)) }
    },
  })
  const manager = createRunManager(registry, store, 'fixture', () => {})
  const plan = registry.resolve(branching.id, 'fixture')
  const run = await manager.start(plan, input, createParameterStore(plan).snapshot())
  expect(run.status).toBe('succeeded')
  expect(run.executorLabel).toBe('测试执行器')
  expect(run.inputBindings.source).toBe(ref)
  expect(split).toHaveBeenCalledOnce()
  expect(repeatedInputs).toEqual(Array(2).fill(run.dataInstances.a.dataRef.id))
  expect(store.read(run.dataInstances.result.dataRef).value).toBe(37)
  expect(Object.values(run.operationStates).every(stage => stage.status === 'succeeded')).toBe(true)
  const show = vi.fn(() => ({ blob: new Blob(), schema: { type: 'encoded' } }))
  const dataRef = run.dataInstances.result.dataRef
  await store.preview(dataRef, 'renderer-a', show)
  await store.preview(dataRef, 'renderer-b', show)
  expect(split).toHaveBeenCalledOnce()
  manager.clear()
  expect(() => store.read(dataRef)).toThrow('引用不可用')
  expect(store.read(ref).value).toBe(4)
})

test('同一份定义能选择另一个已注册执行环境', async () => {
  const { store, input } = setup()
  const definitions = operations.map(operation => ({
    ...operation,
    implementations: [...operation.implementations, { ...operation.implementations[0], executorId: 'alternate' }],
  }))
  const registry = createPipelineRegistry({
    algorithms: [branching],
    operations: definitions,
    executors: ['fixture', 'alternate'].map((id, index) => ({
      id,
      label: '执行环境 ' + id,
      implementations: [
        { spec: definitions[0].implementations[index], invoke: () => ({ a: output(index + 1), b: output(0) }) },
        { spec: definitions[1].implementations[index], invoke: () => ({ output: output(0) }) },
        { spec: definitions[2].implementations[index], invoke: () => ({ result: output(0) }) },
      ],
    })),
  })
  for (const [index, executor] of ['fixture', 'alternate'].entries()) {
    const plan = registry.resolve(branching.id, executor)
    const manager = createRunManager(registry, store, executor, () => {})
    const run = await manager.start(plan, input, createParameterStore(plan).snapshot())
    expect(run.status).toBe('succeeded')
    expect(run.executorId).toBe(executor)
    expect(store.read(run.dataInstances.a.dataRef).value).toBe(index + 1)
    manager.clear()
  }
})

test('缺少必需输出会停止下游并释放操作已返回的产物', async () => {
  const { store, input } = setup()
  const next = vi.fn(() => ({}))
  const dispose = vi.fn()
  const registry = fixtureRegistry({ split: () => ({ a: output(1, dispose) }), repeat: next })
  const plan = registry.resolve(branching.id, 'fixture')
  const manager = createRunManager(registry, store, 'fixture', () => {})
  const failure = await manager.start(plan, input, createParameterStore(plan).snapshot())
  expect(failure.status).toBe('failed')
  expect(failure.operationStates['z-split']).toMatchObject({ status: 'failed', message: expect.stringContaining('输出端口 b') })
  expect(next).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
  expect(failure.dataInstances).toEqual({})
})

test('替换运行后延迟释放正在使用的素材，迟到产物完成后清理', async () => {
  const { store, input, disposed, ref } = setup()
  const publish = vi.fn()
  const releaseOutput = vi.fn()
  let complete!: () => void
  const registry = fixtureRegistry({
    split: () => new Promise(resolve => {
      complete = () => resolve({ a: output(1, releaseOutput), b: output(2) })
    }),
  })
  const plan = registry.resolve(branching.id, 'fixture')
  const manager = createRunManager(registry, store, 'fixture', publish)
  const pending = manager.start(plan, input, createParameterStore(plan).snapshot())
  manager.clear()
  store.release(input.owner)
  expect(store.read(ref).value).toBe(4)
  expect(disposed).not.toHaveBeenCalled()
  complete()
  expect((await pending).status).toBe('cancelled')
  expect(publish).toHaveBeenLastCalledWith()
  expect(releaseOutput).toHaveBeenCalledOnce()
  expect(disposed).toHaveBeenCalledOnce()
})
