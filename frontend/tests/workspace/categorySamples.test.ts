import 'fake-indexeddb/auto'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import type { OperationCall } from '../../src/core/execution/contracts'
import { openCvArtifactCodec } from '../../src/executors/opencv/persistence'
import type { SavedRun } from '../../src/core/execution/runJournal'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { canny } from '../../src/algorithms/edge-detection/canny'
import { createExperimentDatabase, type ExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import MediaInput from '../../src/features/media-input/MediaInput.vue'
import PipelineWorkspace from '../../src/workspace/PipelineWorkspace.vue'
import { testCannyRegistry } from '../fixtures/canny'

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('crypto', webcrypto)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function outputBlobs(call: OperationCall) {
  return Object.fromEntries([...call.outputs].map(([port, node]) => [port, {
    schema: node.schema, value: new Blob([port], { type: 'image/png' }),
  }]))
}

function open(database: ExperimentDatabase, categoryId: string, algorithm = canny, invoke?: (call: OperationCall) => ReturnType<typeof outputBlobs>) {
  const wrapper = mount(PipelineWorkspace, {
    props: { database, categoryId, registry: testCannyRegistry(algorithm, invoke), artifactCodec: openCvArtifactCodec, algorithmId: algorithm.id, executorId: OPENCV_ENVIRONMENT.id },
    global: { plugins: [PrimeVue] }, attachTo: document.body,
  })
  const select = (label: string, time?: number) => wrapper.getComponent(MediaInput).vm.$emit('select', {
    label, blob: new Blob([label], { type: 'image/png' }),
    metadata: time === undefined ? {} : { source: 'video-frame', time },
  })
  const button = (label: string) => wrapper.get('button[aria-label="' + label + '"]')
  const waitForSample = (name: string) => vi.waitFor(() => expect(wrapper.get('[aria-label="已保存素材"]').text()).toContain(name))
  return { wrapper, select, waitForSample, button }
}

test('分类各自恢复最新选择，同时仍可找回 A 并保留视频帧时间', async () => {
  const name = 'test:' + crypto.randomUUID()
  const db = createExperimentDatabase(name)
  const categoryA = open(db, 'A')
  categoryA.select('图像 A')
  await categoryA.waitForSample('图像 A')
  const picker = categoryA.wrapper.get<HTMLSelectElement>('[aria-label="已保存素材"]')
  const imageId = picker.element.value
  categoryA.select('视频帧 · 2.25 s', 2.25)
  await categoryA.waitForSample('2.25 s')
  expect(picker.element.value).not.toBe(imageId)
  categoryA.wrapper.unmount()

  const categoryB = open(db, 'B')
  categoryB.select('图像 B')
  await categoryB.waitForSample('图像 B')
  expect(categoryB.wrapper.text()).not.toContain('视频帧')
  categoryB.wrapper.unmount()
  await db.close()

  const reopened = createExperimentDatabase(name)
  const restored = open(reopened, 'A')
  await vi.waitFor(() => expect(restored.wrapper.get('.file-state').text()).toBe('视频帧 · 2.25 s'))
  const saved = await reopened.list<{ resources: { metadata: { time?: number } }[] }>('category-sample:A:')
  expect(saved.some(record => record.resources[0].metadata.time === 2.25)).toBe(true)
  await restored.wrapper.get('[aria-label="已保存素材"]').setValue(imageId)
  await vi.waitFor(() => expect(restored.wrapper.get('.file-state').text()).toBe('图像 A'))
  restored.wrapper.unmount()

  const other = open(reopened, 'B')
  await vi.waitFor(() => expect(other.wrapper.get('.file-state').text()).toBe('图像 B'))
  other.wrapper.unmount()

  const incompatible = open(reopened, 'A', {
    ...canny,
    sampleContract: { ...canny.sampleContract, constraints: [{ type: 'image-limits', arguments: { maxBytes: 1 } }] },
  })
  await vi.waitFor(() => expect(incompatible.wrapper.get('[role="alert"]').text()).toContain('不得超过'))
  expect(incompatible.wrapper.get('button[aria-label="运行 Canny"]').attributes('disabled')).toBeDefined()
  expect(incompatible.wrapper.get('.file-state').text()).toBe('图像 A')
  incompatible.wrapper.unmount()
  await reopened.close()
})

test('新素材选择优先于未完成的旧素材恢复', async () => {
  const db = createExperimentDatabase('test:' + crypto.randomUUID())
  const initial = open(db, 'A')
  initial.select('旧图')
  await initial.waitForSample('旧图')
  initial.wrapper.unmount()

  const read = db.read
  let complete!: () => void
  db.read = async <T>(key: string) => {
    const result = await read<T>(key)
    if (key === 'category-selected:A') await new Promise<void>(resolve => { complete = resolve })
    return result
  }
  const current = open(db, 'A')
  await vi.waitFor(() => expect(complete).toBeDefined())
  current.select('新图')
  await current.waitForSample('新图')
  complete()
  await flushPromises()
  expect(current.wrapper.get('.file-state').text()).toBe('新图')
  current.wrapper.unmount()
  await db.close()
})

test('刷新可对比历史结果并逐节点回放，历史不会改变当前阈值或触发计算', async () => {
  const name = 'history-ui:' + crypto.randomUUID()
  const invoke = vi.fn(outputBlobs)
  const database = createExperimentDatabase(name)
  const first = open(database, 'edge-detection', canny, invoke)
  const run = async (low: number) => {
    first.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', low)
    await first.wrapper.vm.$nextTick()
    await first.button('运行 Canny').trigger('click')
    await vi.waitFor(() => expect(first.wrapper.get('.result-info').text()).toMatch(new RegExp('低阈值\\s+' + low)))
  }
  first.select('保留原图')
  await first.waitForSample('保留原图')
  await run(60)
  await run(80)
  expect(invoke).toHaveBeenCalledTimes(5)
  first.wrapper.unmount()
  await database.close()

  const reopened = createExperimentDatabase(name)
  const current = open(reopened, 'edge-detection', canny, invoke)
  await current.button('运行历史').trigger('click')
  const runs = (await reopened.list<SavedRun>('history:')).sort((a, b) => Number(b.parameters.low) - Number(a.parameters.low))
  await vi.waitFor(() => expect(current.wrapper.findAll('[aria-label="运行记录"] option')).toHaveLength(2))
  await current.wrapper.get('[aria-label="运行记录"]').setValue(runs[0].id)
  await current.wrapper.get('[aria-label="对比记录"]').setValue(runs[1].id)
  await vi.waitFor(() => expect(current.wrapper.findAll('.history-results img')).toHaveLength(4))
  expect(current.wrapper.findAll('.historical-parameters').map(item => item.text())).toEqual([
    '低阈值 80 · 高阈值 150', '低阈值 60 · 高阈值 150',
  ])
  expect(current.wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(50)

  await current.wrapper.get('[aria-label="对比记录"]').setValue('')
  await current.button('开始回放').trigger('click')
  expect(current.wrapper.get('.history-step').text()).toContain('缓存命中')
  const edgeStep = runs[0].steps.findIndex(step => Object.hasOwn(step.artifacts, 'edges'))
  expect(edgeStep).toBeGreaterThan(0)
  for (let i = 0; i < edgeStep; i++) await current.button('下一节点').trigger('click')
  expect(current.wrapper.get('.history-step').text()).toContain('实际计算')
  await vi.waitFor(() => expect(current.wrapper.get('.history-results img').attributes('alt')).toBe('边缘图'))
  await current.button('上一节点').trigger('click')
  expect(current.wrapper.get('.history-step').text()).toContain('缓存命中')
  expect(invoke).toHaveBeenCalledTimes(5)
  current.wrapper.unmount()
  await reopened.close()
})

test('历史能显示失败节点和缺失产物，本地写入失败时仍可处理素材', async () => {
  const db = createExperimentDatabase('history-errors:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const app = open(db, 'edge-detection', canny, invoke)
  app.select('旧图')
  await app.waitForSample('旧图')
  await app.button('运行 Canny').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.find('.result-info').exists()).toBe(true))
  const [first] = await db.list<SavedRun>('history:')
  const write = db.write
  app.select('新图')
  await app.waitForSample('新图')
  invoke.mockImplementationOnce(() => { throw new Error('测试失败') })
  await app.button('运行 Canny').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.get('[role="alert"]').text()).toContain('测试失败'))

  const read = db.read
  const lost = first.steps.find(step => step.artifacts.edges)?.artifacts.edges
  db.read = key => key === 'artifact:' + lost ? Promise.resolve(undefined) : read(key)
  await app.button('运行历史').trigger('click')
  const select = () => app.wrapper.get('[aria-label="运行记录"]')
  await vi.waitFor(() => expect(select().findAll('option')).toHaveLength(2))
  expect(select().text()).toContain('失败')
  await app.button('开始回放').trigger('click')
  expect(app.wrapper.get('.history-step').text()).toContain('测试失败')
  await select().setValue(first.id)
  await vi.waitFor(() => expect(app.wrapper.get('.history-results').text()).toContain('产物不可用'))

  db.write = (entries, signal) => entries.some(([key]) => key.startsWith('history:'))
    ? Promise.reject(new Error('空间不足')) : write(entries, signal)
  await app.button('运行 Canny').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.find('.result-info').exists()).toBe(true))
  expect(app.wrapper.text()).toContain('刷新后可能丢失')
  expect((await db.list<SavedRun>('history:')).some(run => run.id === first.id)).toBe(true)
  app.wrapper.unmount()
  await db.close()
})

test('未开始的防抖任务不产生历史记录', async () => {
  const database = createExperimentDatabase('debounce-history:' + crypto.randomUUID())
  const algorithm = { ...canny, parameters: canny.parameters?.map(spec => ({ ...spec, updatePolicy: 'debounce' as const })) }
  const app = open(database, 'edge-detection', algorithm)
  app.select('A')
  await app.waitForSample('A')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    app.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 70)
    await vi.advanceTimersByTimeAsync(299)
    app.select('B')
    await vi.advanceTimersByTimeAsync(301)
    expect(await database.list('history:')).toEqual([])
  } finally {
    vi.useRealTimers()
    app.wrapper.unmount()
    await database.close()
  }
})
