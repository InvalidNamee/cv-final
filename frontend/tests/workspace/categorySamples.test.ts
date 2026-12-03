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
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { createExperimentDatabase, type ExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { createPipelineRegistry } from '../../src/core/pipeline/registry'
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

function open(database: ExperimentDatabase, categoryId: string, algorithm = canny,
  invoke?: (call: OperationCall) => ReturnType<typeof outputBlobs>, registry = testCannyRegistry(algorithm, invoke)) {
  const wrapper = mount(PipelineWorkspace, {
    props: { database, categoryId, registry, artifactCodec: openCvArtifactCodec, algorithmId: algorithm.id, executorId: OPENCV_ENVIRONMENT.id },
    global: { plugins: [PrimeVue], stubs: { teleport: true } }, attachTo: document.body,
  })
  const button = (label: string) => wrapper.get('button[aria-label="' + label + '"]')
  const select = async (label: string, time?: number) => {
    if (!wrapper.findComponent(MediaInput).exists()) await button('选择素材').trigger('click')
    wrapper.getComponent(MediaInput).vm.$emit('select', {
      label, blob: new Blob([label], { type: 'image/png' }),
      metadata: time === undefined ? {} : { source: 'video-frame', time },
    })
    await wrapper.vm.$nextTick()
  }
  const waitForSample = (name: string) => vi.waitFor(async () => {
    const rows = await database.list<{ name: string }>('category-sample:' + categoryId + ':')
    expect(rows.some(row => row.name.includes(name))).toBe(true)
  })
  return { wrapper, select, waitForSample, button }
}

test('五个经典实验共用素材，切回可恢复旧 Canny 及 FAST 标记图', async () => {
  const db = createExperimentDatabase('classic-switch:' + crypto.randomUUID())
  const categoryId = 'edge-detection'
  const invoke = vi.fn(outputBlobs)
  const first = open(db, categoryId, canny, invoke)
  await first.select('视频帧 · 1.50 s', 1.5)
  await first.waitForSample('1.50 s')
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.find('.result-info').exists()).toBe(true))
  const [newest] = await db.list<SavedRun>('history:')
  await db.write([['history:legacy-canny', { ...newest, id: 'legacy-canny', algorithmVersion: '2.0.0',
    createdAt: newest.createdAt - 1 }]])
  first.wrapper.unmount()

  const registry = createPipelineRegistry({ ...pipelineRegistrations, executors: [...testCannyRegistry(canny, invoke).executors.values()] })
  const app = open(db, categoryId, canny, invoke, registry)
  const pick = async (name: string) => {
    const entry = app.wrapper.findAll('[role="treeitem"]').find(item => item.text() === name)!
    await entry.get('.p-tree-node-content').trigger('click')
    expect(app.wrapper.get('h1').text()).toBe(name)
    await vi.waitFor(() => expect(app.wrapper.get('.work-toolbar').text()).toContain('视频帧 · 1.50 s'))
  }
  const waitForImage = (name: string) => vi.waitFor(() =>
    expect(app.wrapper.find('.comparison img[alt="' + name + '"]').exists()).toBe(true))
  await waitForImage('边缘图')
  expect(invoke).toHaveBeenCalledTimes(7)
  await app.button('运行历史').trigger('click')
  await app.wrapper.get('[aria-label="运行记录"]').setValue('legacy-canny')
  await vi.waitFor(() => expect(app.wrapper.find('.history-results img[alt="边缘图"]').exists()).toBe(true))
  expect(app.wrapper.get('.history-results').text()).toContain('2.0.0')
  await app.button('关闭历史').trigger('click')
  for (const name of ['高斯平滑', '直方图均衡化', '预设核卷积', 'FAST 角点检测', 'Canny 边缘检测']) {
    await pick(name)
    for (const button of app.wrapper.findAll('.pipeline button[data-operation]')) {
      await button.trigger('click')
      const inspector = app.wrapper.get('.work-inspector')
      expect(inspector.find('.katex').exists(), name + ' ' + button.text()).toBe(true)
      expect(inspector.find('.katex-error').exists(), name + ' ' + button.text()).toBe(false)
      expect(inspector.findAll('.inspector-fields > p').some(item => item.text().includes('。')), button.text()).toBe(true)
    }
  }
  await pick('FAST 角点检测')
  await app.button('运行全部').trigger('click')
  await waitForImage('角点标记图')
  const fastCalls = invoke.mock.calls.length
  await pick('Canny 边缘检测')
  await waitForImage('边缘图')
  await pick('FAST 角点检测')
  await waitForImage('角点标记图')
  expect(app.wrapper.text()).toContain('已恢复的运行')
  expect(invoke).toHaveBeenCalledTimes(fastCalls)
  app.wrapper.unmount()
  await db.close()
})

test('分类各自恢复最新选择，同时仍可找回 A 并保留视频帧时间', async () => {
  const name = 'test:' + crypto.randomUUID()
  const db = createExperimentDatabase(name)
  const categoryA = open(db, 'A')
  await categoryA.select('图像 A')
  await categoryA.waitForSample('图像 A')
  const imageId = await db.read<string>('category-selected:A')
  expect(imageId).toBeDefined()
  await categoryA.select('视频帧 · 2.25 s', 2.25)
  await categoryA.waitForSample('2.25 s')
  expect(await db.read('category-selected:A')).not.toBe(imageId)
  categoryA.wrapper.unmount()

  const categoryB = open(db, 'B')
  await categoryB.select('图像 B')
  await categoryB.waitForSample('图像 B')
  expect(categoryB.wrapper.text()).not.toContain('视频帧')
  categoryB.wrapper.unmount()
  await db.close()

  const reopened = createExperimentDatabase(name)
  const restored = open(reopened, 'A')
  await vi.waitFor(() => expect(restored.wrapper.get('.work-toolbar').text()).toContain('视频帧 · 2.25 s'))
  const saved = await reopened.list<{ resources: { metadata: { time?: number } }[] }>('category-sample:A:')
  expect(saved.some(record => record.resources[0].metadata.time === 2.25)).toBe(true)
  await restored.button('选择素材').trigger('click')
  await restored.wrapper.get('[aria-label="已保存素材"]').setValue(imageId!)
  await vi.waitFor(async () => expect(await reopened.read('category-selected:A')).toBe(imageId))
  await vi.waitFor(() => expect(restored.wrapper.get('.work-toolbar').text()).toContain('图像 A'))
  restored.wrapper.unmount()

  const other = open(reopened, 'B')
  await vi.waitFor(() => expect(other.wrapper.get('.work-toolbar').text()).toContain('图像 B'))
  other.wrapper.unmount()

  const incompatible = open(reopened, 'A', {
    ...canny,
    sampleContract: { ...canny.sampleContract, constraints: [{ type: 'image-limits', arguments: { maxBytes: 1 } }] },
  })
  await vi.waitFor(() => expect(incompatible.wrapper.get('[role="alert"]').text()).toContain('不得超过'))
  expect(incompatible.wrapper.get('button[aria-label="运行全部"]').attributes('disabled')).toBeDefined()
  expect(incompatible.wrapper.get('.work-toolbar').text()).toContain('图像 A')
  incompatible.wrapper.unmount()
  await reopened.close()
})

test('新素材选择优先于未完成的旧素材恢复', async () => {
  const db = createExperimentDatabase('test:' + crypto.randomUUID())
  const initial = open(db, 'A')
  await initial.select('旧图')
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
  await current.select('新图')
  await current.waitForSample('新图')
  complete()
  await flushPromises()
  expect(current.wrapper.get('.work-toolbar').text()).toContain('新图')
  current.wrapper.unmount()
  await db.close()
})

test('刷新将最新兼容结果装回流程，手动对比和回放不改动当前结果', async () => {
  const name = 'history-ui:' + crypto.randomUUID()
  const invoke = vi.fn(outputBlobs)
  const database = createExperimentDatabase(name)
  const first = open(database, 'edge-detection', canny, invoke)
  const run = async (low: number) => {
    first.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', low)
    await first.wrapper.vm.$nextTick()
    await first.button('运行全部').trigger('click')
    await vi.waitFor(() => expect(first.wrapper.get('.result-info').text()).toMatch(new RegExp('低阈值\\s+' + low)))
  }
  await first.select('保留原图')
  await first.waitForSample('保留原图')
  await run(60)
  await run(80)
  expect(invoke).toHaveBeenCalledTimes(9)
  const originals = await database.list<SavedRun>('history:')
  const latest = originals.find(record => record.parameters.low === 80)!
  await database.write([
    ['history:older-version', { ...latest, id: 'older-version', createdAt: latest.createdAt + 1, algorithmVersion: '1.0.0' }],
    ['history:other-executor', { ...latest, id: 'other-executor', createdAt: latest.createdAt + 2, executorId: 'other' }],
    ['history:bad-parameters', { ...latest, id: 'bad-parameters', createdAt: latest.createdAt + 3, parameters: { low: 99, high: 150 } }],
    ['history:other-category', { ...latest, id: 'other-category', createdAt: latest.createdAt + 4, categoryId: 'other' }],
  ])
  first.wrapper.unmount()
  await database.close()

  const reopened = createExperimentDatabase(name)
  const current = open(reopened, 'edge-detection', canny, invoke)
  await vi.waitFor(() => expect(current.wrapper.get('.result-info').text()).toMatch(/低阈值\s+80/))
  expect(current.wrapper.text()).toContain('已恢复的运行 · 原状态：成功')
  await vi.waitFor(() => expect(current.wrapper.findAll('.pipeline img')).toHaveLength(10))
  await current.wrapper.get('.pipeline button[aria-label="边缘图"]').trigger('click')
  await vi.waitFor(() => expect(current.wrapper.get('.step-detail img').attributes('alt')).toBe('边缘图'))
  await current.button('运行历史').trigger('click')
  const runs = originals.sort((a, b) => Number(b.parameters.low) - Number(a.parameters.low))
  await vi.waitFor(() => expect(current.wrapper.findAll('[aria-label="运行记录"] option')).toHaveLength(6))
  await current.wrapper.get('[aria-label="运行记录"]').setValue(runs[0].id)
  await current.wrapper.get('[aria-label="对比记录"]').setValue(runs[1].id)
  await vi.waitFor(() => expect(current.wrapper.findAll('.run-comparison img')).toHaveLength(4))
  expect(current.wrapper.findAll('.run-comparison .historical-parameters').map(item => item.text())).toEqual([
    '低阈值 80 · 高阈值 150', '低阈值 60 · 高阈值 150',
  ])
  await current.wrapper.get('[data-operation="classify-edges"]').trigger('click')
  expect(current.wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(80)

  await current.wrapper.get('[aria-label="对比记录"]').setValue('')
  await current.button('开始回放').trigger('click')
  expect(current.wrapper.get('.history-step').text()).toContain('缓存命中')
  const edgeStep = runs[0].steps.findIndex(step => Object.hasOwn(step.artifacts, 'edges'))
  expect(edgeStep).toBeGreaterThan(0)
  for (let i = 0; i < edgeStep; i++) await current.button('下一节点').trigger('click')
  expect(current.wrapper.get('.history-step').text()).toContain('实际计算')
  await vi.waitFor(() => expect(current.wrapper.get('.history-results img').attributes('alt')).toBe('边缘图'))
  await current.button('上一节点').trigger('click')
  expect(current.wrapper.get('.history-step').text()).toContain('双阈值分类')
  expect(invoke).toHaveBeenCalledTimes(9)
  expect(await reopened.list('history:')).toHaveLength(6)
  current.wrapper.unmount()
  await reopened.close()
})

test('部分运行可原位续跑，恢复和下一步保留旧记录与原有预览', async () => {
  const db = createExperimentDatabase('resume:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'edge-detection', canny, invoke)
  await first.select('续跑素材')
  await first.waitForSample('续跑素材')
  await first.button('单步运行').trigger('click')
  await vi.waitFor(async () => expect((await db.list<SavedRun>('history:'))[0]?.status).toBe('partial'))
  const [previous] = await db.list<SavedRun>('history:')
  first.wrapper.unmount()

  const resumed = open(db, 'edge-detection', canny, invoke)
  await vi.waitFor(() => expect(resumed.wrapper.get('.operation-item:has([data-operation="smooth-image"])').text()).toContain('下一步'))
  await vi.waitFor(() => expect(resumed.wrapper.findAll('.pipeline img')).toHaveLength(2))
  expect(resumed.wrapper.text()).toContain('已恢复的运行 · 原状态：部分完成')
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(await db.list('history:')).toEqual([previous])
  await resumed.button('单步运行').trigger('click')
  await vi.waitFor(() => expect(resumed.wrapper.findAll('.pipeline img')).toHaveLength(3))
  expect(invoke).toHaveBeenCalledTimes(2)
  await vi.waitFor(async () => {
    const records = await db.list<SavedRun>('history:')
    expect(records).toHaveLength(2)
    expect(records.find(record => record.id === previous.id)).toEqual(previous)
    expect(records.find(record => record.id !== previous.id)?.steps.map(step => step.operationId)).toEqual(['to-gray', 'smooth-image'])
  })
  resumed.wrapper.unmount()
  await db.close()
})

test('兼容记录中只恢复可读产物和依赖仍就绪的分支，换回素材可以再恢复', async () => {
  const db = createExperimentDatabase('missing-artifact:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'edge-detection', canny, invoke)
  await first.select('保存的图')
  await first.waitForSample('保存的图')
  const id = await db.read<string>('category-selected:edge-detection')
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.find('.result-info').exists()).toBe(true))
  const [record] = await db.list<SavedRun>('history:')
  first.wrapper.unmount()

  const read = db.read
  const missing = new Set(['magnitude', 'classes'].map(node => 'artifact:' + record.steps.find(step => step.artifacts[node])?.artifacts[node]))
  db.read = key => missing.has(key) ? Promise.resolve(undefined) : read(key)
  const restored = open(db, 'edge-detection', canny, invoke)
  await vi.waitFor(() => expect(restored.wrapper.text()).toContain('已恢复的运行 · 原状态：成功'))
  const images = () => restored.wrapper.findAll('.pipeline img').map(img => img.attributes('alt'))
  await vi.waitFor(() => expect(images()).toContain('细化图'))
  expect(images()).toContain('梯度方向')
  expect(images()).not.toContain('梯度幅值')
  expect(images()).not.toContain('强弱边缘图')
  expect(images()).not.toContain('边缘图')
  await restored.select('另一素材')
  await restored.waitForSample('另一素材')
  expect(restored.wrapper.text()).not.toContain('已恢复的运行')
  await restored.button('选择素材').trigger('click')
  await restored.wrapper.get('[aria-label="已保存素材"]').setValue(id!)
  await vi.waitFor(() => expect(images()).toContain('细化图'))
  expect(invoke).toHaveBeenCalledTimes(7)
  restored.wrapper.unmount()
  await db.close()
})

test('恢复等待产物时修改参数，迟到的历史不会覆盖编辑', async () => {
  const db = createExperimentDatabase('recovery-race:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'edge-detection', canny, invoke)
  await first.select('保存的图')
  await first.waitForSample('保存的图')
  first.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 80)
  await first.wrapper.vm.$nextTick()
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.find('.result-info').exists()).toBe(true))
  const [record] = await db.list<SavedRun>('history:')
  first.wrapper.unmount()

  const read = db.read
  let complete!: () => void
  db.read = async <T>(key: string) => {
    const value = await read<T>(key)
    if (key === 'artifact:' + record.steps[0].artifacts.gray) await new Promise<void>(resolve => { complete = resolve })
    return value
  }
  const reopened = open(db, 'edge-detection', canny, invoke)
  await vi.waitFor(() => expect(complete).toBeDefined())
  reopened.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 65)
  complete()
  await flushPromises()
  expect(reopened.wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(65)
  expect(reopened.wrapper.text()).not.toContain('已恢复的运行')
  expect(invoke).toHaveBeenCalledTimes(7)
  expect(await db.list('history:')).toHaveLength(1)
  reopened.wrapper.unmount()
  await db.close()
})

test('历史能显示失败节点和缺失产物，本地写入失败时仍可处理素材', async () => {
  const db = createExperimentDatabase('history-errors:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const app = open(db, 'edge-detection', canny, invoke)
  await app.select('旧图')
  await app.waitForSample('旧图')
  await app.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.find('.result-info').exists()).toBe(true))
  const [first] = await db.list<SavedRun>('history:')
  const write = db.write
  await app.select('新图')
  await app.waitForSample('新图')
  invoke.mockImplementationOnce(() => { throw new Error('测试失败') })
  await app.button('运行全部').trigger('click')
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
  await app.button('运行全部').trigger('click')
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
  await app.select('A')
  await app.waitForSample('A')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    app.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 70)
    await vi.advanceTimersByTimeAsync(299)
    await app.select('B')
    await vi.advanceTimersByTimeAsync(301)
    expect(await database.list('history:')).toEqual([])
  } finally {
    vi.useRealTimers()
    app.wrapper.unmount()
    await database.close()
  }
})
