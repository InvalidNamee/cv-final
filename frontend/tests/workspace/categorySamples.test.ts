import 'fake-indexeddb/auto'
import { Blob as NodeBlob } from 'node:buffer'
import { webcrypto } from 'node:crypto'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import InputNumber from 'primevue/inputnumber'
import type { OperationCall, OperationImplementation } from '../../src/core/execution/contracts'
import { openCvArtifactCodec } from '../../src/executors/opencv/persistence'
import type { SavedRun } from '../../src/core/execution/runJournal'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { basicExperiments } from '../../src/algorithms/basic'
import { canny } from '../../src/algorithms/basic/canny'
import { pipelineRegistrations } from '../../src/app/pipelineRegistry'
import { createExperimentDatabase, type ExperimentDatabase } from '../../src/core/data/experimentDatabase'
import { createPipelineRegistry } from '../../src/core/registry/registry'
import { defineCategory } from '../../src/core/schema/sample'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import MediaInput from '../../src/samples/ui/MediaInput.vue'
import UserSampleLibrary from '../../src/samples/ui/UserSampleLibrary.vue'
import { clearExperimentCaches, currentPrefix, cachePrefix } from '../../src/core/data/experimentCache'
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
  invoke?: OperationImplementation['invoke'], registry = testCannyRegistry(algorithm, invoke)) {
  const wrapper = mount(PipelineWorkspace, {
    props: { database, categoryId, registry, artifactCodec: openCvArtifactCodec, algorithmId: algorithm.id, executorId: OPENCV_ENVIRONMENT.id },
    global: { plugins: [PrimeVue], stubs: { teleport: true } }, attachTo: document.body,
  })
  const button = (label: string) => wrapper.get('button[aria-label="' + label + '"]')
  const select = async (label: string, time?: number) => {
    if (!wrapper.findComponent(MediaInput).exists()) await button('选择素材').trigger('click')
    wrapper.getComponent(MediaInput).vm.$emit('select', {
      label, blob: new Blob([label], { type: 'image/png' }),
      metadata: time === undefined ? { source: 'local-file' } : { source: 'video-frame', sourceName: label, time },
    })
    await wrapper.vm.$nextTick()
  }
  const waitForSample = (name: string) => vi.waitFor(async () => {
    const rows = await database.list<{ name: string }>('user-sample:v2:')
    expect(rows.some(row => row.name.includes(name))).toBe(true)
  })
  const chooseSaved = async (id: string) => {
    if (!wrapper.findComponent(UserSampleLibrary).exists()) await button('选择素材').trigger('click')
    wrapper.getComponent(UserSampleLibrary).vm.$emit('choose', id)
    await flushPromises()
  }
  return { wrapper, select, waitForSample, button, chooseSaved }
}

test('迁入基础分类的实验共用素材，且孤立分类记录不影响 Canny 恢复', async () => {
  const db = createExperimentDatabase('classic-switch:' + crypto.randomUUID())
  const categoryId = 'basic-image-processing'
  await db.write([['category-selected:edge-detection', 'missing-legacy-sample']])
  const invoke = vi.fn(outputBlobs)
  const first = open(db, categoryId, canny, invoke)
  await first.select('视频帧 · 1.50 s', 1.5)
  await first.waitForSample('1.50 s')
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.get('.status-line').text()).toContain('处理完成'))
  expect(await db.list('history:')).toEqual([])
  first.wrapper.unmount()

  const registry = createPipelineRegistry({ ...pipelineRegistrations, executors: [...testCannyRegistry(canny, invoke).executors.values()] })
  const app = open(db, categoryId, canny, invoke, registry)
  const pick = async (name: string) => {
    const entry = app.wrapper.findAll('[role="treeitem"]').find(item => item.text() === name)!
    await entry.get('.p-tree-node-content').trigger('click')
    expect(app.wrapper.get('h1').text()).toBe(name)
    await vi.waitFor(() => expect(app.wrapper.get('.status-line').text()).toContain('视频帧 · 1.50 s'))
    expect(app.wrapper.get('.work-toolbar').text()).not.toContain('视频帧')
  }
  const waitForImage = (name: string) => vi.waitFor(() =>
    expect(app.wrapper.find('.pipeline img[alt="' + name + '"]').exists()).toBe(true))
  await waitForImage('边缘图')
  expect(invoke).toHaveBeenCalledTimes(7)
  expect(app.wrapper.find('[aria-label="运行历史"]').exists()).toBe(false)
  for (const name of ['高斯平滑', '直方图均衡化', '预设核卷积', 'Canny 边缘检测']) {
    await pick(name)
    for (const button of app.wrapper.findAll('.pipeline button[data-operation]')) {
      await button.trigger('click')
      const inspector = app.wrapper.get('.step-detail')
      expect(inspector.find('.katex').exists(), name + ' ' + button.text()).toBe(true)
      expect(inspector.find('.katex-error').exists(), name + ' ' + button.text()).toBe(false)
      expect(inspector.text().includes('。'), button.text()).toBe(true)
    }
  }
  await waitForImage('边缘图')
  expect(invoke).toHaveBeenCalledTimes(7)
  expect(await db.read('category-selected:edge-detection')).toBe('missing-legacy-sample')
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
  expect(categoryB.wrapper.get('.status-line').text()).not.toContain('视频帧')
  categoryB.wrapper.unmount()
  await db.close()

  const reopened = createExperimentDatabase(name)
  const restored = open(reopened, 'A')
  await vi.waitFor(() => expect(restored.wrapper.get('.status-line').text()).toContain('视频帧 · 2.25 s'))
  const saved = await reopened.list<{ resources: { metadata: { time?: number } }[] }>('user-sample:v2:')
  expect(saved.some(record => record.resources[0].metadata.time === 2.25)).toBe(true)
  await restored.button('选择素材').trigger('click')
  await restored.chooseSaved(imageId!)
  await vi.waitFor(async () => expect(await reopened.read('category-selected:A')).toBe(imageId))
  await vi.waitFor(() => expect(restored.wrapper.get('.status-line').text()).toContain('图像 A'))
  restored.wrapper.unmount()

  const other = open(reopened, 'B')
  await vi.waitFor(() => expect(other.wrapper.get('.status-line').text()).toContain('图像 B'))
  other.wrapper.unmount()

  const incompatible = open(reopened, 'A', {
    ...canny,
    sampleContract: { ...canny.sampleContract, constraints: [{ type: 'image-limits', arguments: { maxBytes: 1 } }] },
  })
  await vi.waitFor(() => expect(incompatible.wrapper.get('[role="alert"]').text()).toContain('不得超过'))
  expect(incompatible.wrapper.get('button[aria-label="运行全部"]').attributes('disabled')).toBeDefined()
  expect(incompatible.wrapper.get('.status-line').text()).not.toContain('图像 A')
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
  expect(current.wrapper.get('.status-line').text()).toContain('新图')
  current.wrapper.unmount()
  await db.close()
})

test('刷新只恢复最新兼容当前状态，不再提供历史对比或回放', async () => {
  const name = 'current-ui:' + crypto.randomUUID()
  const invoke = vi.fn(outputBlobs)
  const database = createExperimentDatabase(name)
  const first = open(database, 'basic-image-processing', canny, invoke)
  await first.select('保留原图')
  await first.waitForSample('保留原图')
  for (const low of [60, 80]) {
    first.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', low)
    await first.wrapper.vm.$nextTick()
    await first.button('运行全部').trigger('click')
    await vi.waitFor(() => expect(first.wrapper.get('.status-line .status-tag').text()).toBe('处理完成'))
  }
  expect(invoke).toHaveBeenCalledTimes(9)
  const originals = await database.list<SavedRun>(currentPrefix(canny.id))
  expect(originals).toHaveLength(1)
  const latest = originals[0]
  await database.write([
    [currentPrefix(canny.id) + 'older-version', { ...latest, id: 'older-version', createdAt: latest.createdAt + 1, algorithmVersion: '1.0.0' }],
    [currentPrefix(canny.id) + 'other-executor', { ...latest, id: 'other-executor', createdAt: latest.createdAt + 2, executorId: 'other' }],
    [currentPrefix(canny.id) + 'bad-parameters', { ...latest, id: 'bad-parameters', createdAt: latest.createdAt + 3, parameters: { low: 99, high: 150 } }],
    [currentPrefix(canny.id) + 'other-category', { ...latest, id: 'other-category', createdAt: latest.createdAt + 4, categoryId: 'other' }],
  ])
  first.wrapper.unmount()
  await database.close()
  const reopened = createExperimentDatabase(name)
  const current = open(reopened, 'basic-image-processing', canny, invoke)
  await vi.waitFor(() => expect(current.wrapper.get('.status-line').text()).toContain('已恢复'))
  expect(current.wrapper.get('.status-line').text()).toContain('成功')
  expect(current.wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(80)
  await vi.waitFor(() => expect(current.wrapper.find('.pipeline button[aria-label="边缘图"]').exists()).toBe(true))
  await current.wrapper.get('.pipeline button[aria-label="边缘图"]').trigger('click')
  await vi.waitFor(() => expect(current.wrapper.get('.step-detail img').attributes('alt')).toBe('边缘图'))
  for (const label of ['运行历史', '开始回放', '加入对比']) expect(current.wrapper.find('[aria-label="' + label + '"]').exists()).toBe(false)
  expect(invoke).toHaveBeenCalledTimes(9)
  expect(await reopened.list('history:')).toEqual([])
  current.wrapper.unmount()
  await reopened.close()
})

test('部分运行可原位续跑，恢复和下一步保留旧记录与原有预览', async () => {
  const db = createExperimentDatabase('resume:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'basic-image-processing', canny, invoke)
  await first.select('续跑素材')
  await first.waitForSample('续跑素材')
  await first.button('单步运行').trigger('click')
  await vi.waitFor(async () => expect((await db.list<SavedRun>(currentPrefix(canny.id)))[0]?.status).toBe('partial'))
  const [previous] = await db.list<SavedRun>(currentPrefix(canny.id))
  first.wrapper.unmount()

  const resumed = open(db, 'basic-image-processing', canny, invoke)
  await vi.waitFor(() => expect(resumed.wrapper.get('.pipeline').text()).toContain('下一步'))
  await vi.waitFor(() => expect(resumed.wrapper.findAll('.pipeline img')).toHaveLength(2))
  expect(resumed.wrapper.get('.status-line').text()).toContain('已恢复')
  expect(resumed.wrapper.get('.status-line').text()).toContain('部分完成')
  expect(invoke).toHaveBeenCalledTimes(1)
  expect(await db.list(currentPrefix(canny.id))).toEqual([previous])
  await resumed.button('单步运行').trigger('click')
  await vi.waitFor(() => expect(resumed.wrapper.findAll('.pipeline img')).toHaveLength(3))
  expect(invoke).toHaveBeenCalledTimes(2)
  await vi.waitFor(async () => {
    const records = await db.list<SavedRun>(currentPrefix(canny.id))
    expect(records).toHaveLength(1)
    expect(records[0].id).not.toBe(previous.id)
    expect(records[0].steps.map(step => step.operationId)).toEqual(['to-gray', 'smooth-image'])
  })
  resumed.wrapper.unmount()
  await db.close()
})

test('兼容记录中只恢复可读产物和依赖仍就绪的分支，换回素材可以再恢复', async () => {
  const db = createExperimentDatabase('missing-artifact:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'basic-image-processing', canny, invoke)
  await first.select('保存的图')
  await first.waitForSample('保存的图')
  const id = await db.read<string>('category-selected:basic-image-processing')
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.get('.status-line').text()).toContain('处理完成'))
  const [record] = await db.list<SavedRun>(currentPrefix(canny.id))
  first.wrapper.unmount()

  const read = db.read
  const missing = new Set(['magnitude', 'classes'].map(node => 'artifact:' + record.steps.find(step => step.artifacts[node])?.artifacts[node]))
  db.read = key => missing.has(key) ? Promise.resolve(undefined) : read(key)
  const restored = open(db, 'basic-image-processing', canny, invoke)
  await vi.waitFor(() => expect(restored.wrapper.get('.status-line').text()).toContain('已恢复'))
  expect(restored.wrapper.get('.status-line').text()).toContain('部分完成')
  const images = () => restored.wrapper.findAll('.pipeline img').map(img => img.attributes('alt'))
  await vi.waitFor(() => expect(images()).toContain('细化图'))
  expect(images()).toContain('梯度方向')
  expect(images()).not.toContain('梯度幅值')
  expect(images()).not.toContain('强弱边缘图')
  expect(images()).not.toContain('边缘图')
  await restored.select('另一素材')
  await restored.waitForSample('另一素材')
  expect(restored.wrapper.get('.status-line').text()).not.toContain('已恢复')
  await restored.button('选择素材').trigger('click')
  await restored.chooseSaved(id!)
  await vi.waitFor(() => expect(images()).toContain('细化图'))
  expect(invoke).toHaveBeenCalledTimes(7)
  restored.wrapper.unmount()
  await db.close()
})

test('恢复等待产物时修改参数，迟到的历史不会覆盖编辑', async () => {
  const db = createExperimentDatabase('recovery-race:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'basic-image-processing', canny, invoke)
  await first.select('保存的图')
  await first.waitForSample('保存的图')
  first.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 80)
  await first.wrapper.vm.$nextTick()
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.get('.status-line').text()).toContain('处理完成'))
  const [record] = await db.list<SavedRun>(currentPrefix(canny.id))
  first.wrapper.unmount()

  const read = db.read
  let complete!: () => void
  db.read = async <T>(key: string) => {
    const value = await read<T>(key)
    if (key === 'artifact:' + record.steps[0].artifacts.gray) await new Promise<void>(resolve => { complete = resolve })
    return value
  }
  const reopened = open(db, 'basic-image-processing', canny, invoke)
  await vi.waitFor(() => expect(complete).toBeDefined())
  reopened.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 65)
  complete()
  await flushPromises()
  expect(reopened.wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(65)
  expect(reopened.wrapper.get('.status-line').text()).not.toContain('已恢复')
  expect(invoke).toHaveBeenCalledTimes(7)
  expect(await db.list(currentPrefix(canny.id))).toHaveLength(1)
  reopened.wrapper.unmount()
  await db.close()
})

test('当前运行失败可重试，持久保存失败仍保留本页有效结果', async () => {
  const db = createExperimentDatabase('current-errors:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const app = open(db, 'basic-image-processing', canny, invoke)
  await app.select('旧图')
  await app.waitForSample('旧图')
  await app.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.get('.status-line').text()).toContain('处理完成'))
  await app.select('新图')
  await app.waitForSample('新图')
  invoke.mockImplementationOnce(() => { throw new Error('测试失败') })
  await app.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.get('[role="alert"]').text()).toContain('测试失败'))
  expect(app.wrapper.find('[aria-label="运行历史"]').exists()).toBe(false)
  const atomic = db.atomic
  db.atomic = () => Promise.reject(new Error('空间不足'))
  await app.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.get('.status-line').text()).toContain('处理完成'))
  expect(app.wrapper.text()).toContain('部分实验数据仅在当前页面可用')
  expect(await db.list('history:')).toEqual([])
  db.atomic = atomic
  app.wrapper.unmount()
  await db.close()
})

test('未开始的防抖任务不产生历史记录', async () => {
  const database = createExperimentDatabase('debounce-history:' + crypto.randomUUID())
  const algorithm = { ...canny, parameters: canny.parameters?.map(spec => ({ ...spec, updatePolicy: 'debounce' as const })) }
  const app = open(database, 'basic-image-processing', algorithm)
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

test('另一页面清理在飞实验后迟到结果不回填，素材与编辑参数保留', async () => {
  const db = createExperimentDatabase('clear-live:' + crypto.randomUUID())
  const other = createExperimentDatabase(db.name)
  let complete!: () => void
  const invoke = vi.fn<OperationImplementation['invoke']>().mockImplementationOnce(call => new Promise(resolve => {
    complete = () => resolve(outputBlobs(call))
  })).mockImplementation(outputBlobs)
  const app = open(db, 'basic-image-processing', canny, invoke)
  await app.select('保留素材')
  await app.waitForSample('保留素材')
  app.wrapper.findAllComponents(InputNumber)[0].vm.$emit('update:modelValue', 65)
  await app.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(complete).toBeDefined())
  await clearExperimentCaches(other, ['canny'])
  complete()
  await vi.waitFor(() => expect(app.button('运行全部').attributes('disabled')).toBeUndefined())
  await flushPromises()
  expect(app.wrapper.get('.status-line').text()).not.toContain('低阈值')
  expect(app.wrapper.get('.status-line').text()).toContain('保留素材')
  expect(app.wrapper.findAllComponents(InputNumber)[0].props('modelValue')).toBe(65)
  expect(await db.list(currentPrefix('canny'))).toEqual([])
  expect(await db.list(cachePrefix('canny'))).toEqual([])
  await app.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.get('.status-line').text()).toContain('处理完成'))
  expect(invoke).toHaveBeenCalledTimes(8)
  app.wrapper.unmount(); await db.close(); await other.close()
})

test('另一页面清理等待恢复的实验后，恢复产物不会重新发布', async () => {
  const db = createExperimentDatabase('clear-restore:' + crypto.randomUUID())
  const first = open(db, 'basic-image-processing', canny, outputBlobs)
  await first.select('保存的图')
  await first.waitForSample('保存的图')
  await first.button('运行全部').trigger('click')
  await vi.waitFor(() => expect(first.wrapper.get('.status-line').text()).toContain('处理完成'))
  const [record] = await db.list<SavedRun>(currentPrefix('canny'))
  first.wrapper.unmount()
  const read = db.read
  let complete!: () => void
  db.read = async <T>(key: string) => {
    const value = await read<T>(key)
    if (key === 'artifact:' + record.steps[0].artifacts.gray) await new Promise<void>(resolve => { complete = resolve })
    return value
  }
  const second = open(db, 'basic-image-processing', canny, outputBlobs)
  await vi.waitFor(() => expect(complete).toBeDefined())
  const remote = createExperimentDatabase(db.name)
  await clearExperimentCaches(remote, ['canny'])
  complete()
  await flushPromises()
  expect(second.wrapper.get('.status-line').text()).not.toContain('低阈值')
  expect(second.wrapper.get('.status-line').text()).not.toContain('已恢复')
  expect(second.wrapper.get('.status-line').text()).toContain('保存的图')
  second.wrapper.unmount(); await db.close(); await remote.close()
})

test('同一 sidebar 的不同小类共用当前素材', async () => {
  const db = createExperimentDatabase('group-switch:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const gaussian = basicExperiments.find(item => item.id === 'gaussian')!
  const registry = createPipelineRegistry({
    ...pipelineRegistrations,
    algorithms: [canny, gaussian],
    categories: [defineCategory({
      id: 'multi', name: '多组', sampleContract: canny.sampleContract, semanticTags: [],
      groups: [
        { id: 'corners', name: '角点', algorithmIds: [canny.id] },
        { id: 'smooth', name: '平滑', algorithmIds: [gaussian.id] },
      ],
    })],
    executors: [...testCannyRegistry(canny, invoke).executors.values()],
  })
  const app = open(db, 'multi', canny, invoke, registry)
  await app.select('跨组素材')
  await app.waitForSample('跨组素材')
  const entry = app.wrapper.findAll('[role="treeitem"]').find(item => item.text() === '高斯平滑')!
  await entry.get('.p-tree-node-content').trigger('click')
  await vi.waitFor(() => expect(app.wrapper.get('h1').text()).toBe('高斯平滑'))
  await vi.waitFor(() => expect(app.wrapper.get('.status-line').text()).toContain('跨组素材'))
  app.wrapper.unmount()
  await db.close()
})

test.each([
  ['basic-image-processing', 'canny', '经典人像（Astronaut）'],
  ['basic-image-processing', 'color-space', '经典人像（Astronaut）'],
  ['feature-extraction', 'harris', '建筑立面纹理（Chapel）'],
] as const)('%s 无记忆时自动加载首个兼容图像样例，不写入用户素材库且不自动运行', async (categoryId, algorithmId, expectedName) => {
  const db = createExperimentDatabase('auto-demo-' + categoryId + ':' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    blob: async () => new NodeBlob(['demo-image'], { type: 'image/png' }),
  }))
  vi.stubGlobal('fetch', fetchSpy)
  const registry = createPipelineRegistry({
    ...pipelineRegistrations,
    executors: [...testCannyRegistry(canny, invoke).executors.values()],
  })
  const algo = registry.algorithm(algorithmId)!
  const app = open(db, categoryId, algo, invoke, registry)
  try {
    await vi.waitFor(() => expect(app.wrapper.get('.status-line').text()).toContain(expectedName))
    expect(app.wrapper.get('.work-toolbar').text()).not.toContain(expectedName)
    expect(app.button('运行全部').attributes('disabled')).toBeUndefined()
    expect(app.wrapper.get('.status-line').text()).toContain('待运行')
    expect(invoke).not.toHaveBeenCalled()
    expect(await db.list('user-sample:v2:')).toEqual([])
  } finally {
    app.wrapper.unmount()
    await db.close()
  }
})

test('分类已有最近记忆时优先恢复记忆素材，不被默认样例覆盖；抢先选图也不被迟到样例覆盖', async () => {
  const db = createExperimentDatabase('priority-race:' + crypto.randomUUID())
  const invoke = vi.fn(outputBlobs)
  const first = open(db, 'basic-image-processing', canny, invoke)
  await first.select('用户保存图')
  await first.waitForSample('用户保存图')
  first.wrapper.unmount()

  const fetchUnused = vi.fn()
  vi.stubGlobal('fetch', fetchUnused)
  const restored = open(db, 'basic-image-processing', canny, invoke)
  await vi.waitFor(() => expect(restored.wrapper.get('.status-line').text()).toContain('用户保存图'))
  expect(restored.wrapper.get('.work-toolbar').text()).not.toContain('用户保存图')
  expect(fetchUnused).not.toHaveBeenCalled()
  restored.wrapper.unmount()

  let resolveSlowDemo!: (response: { ok: boolean; blob: () => Promise<Blob> }) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { resolveSlowDemo = resolve })))
  const freshDb = createExperimentDatabase('race-fresh:' + crypto.randomUUID())
  const racing = open(freshDb, 'basic-image-processing', canny, invoke)
  await vi.waitFor(() => expect(resolveSlowDemo).toBeDefined())
  await racing.select('抢先手动选图')
  await racing.waitForSample('抢先手动选图')
  resolveSlowDemo({ ok: true, blob: async () => new NodeBlob(['late-demo'], { type: 'image/png' }) as unknown as Blob })
  await flushPromises()
  expect(racing.wrapper.get('.status-line').text()).toContain('抢先手动选图')
  expect(racing.wrapper.get('.status-line').text()).not.toContain('经典人像（Astronaut）')
  expect(racing.wrapper.get('.work-toolbar').text()).not.toContain('抢先手动选图')
  racing.wrapper.unmount()
  await db.close()
  await freshDb.close()
})

test('默认样例加载失败时保持禁用运行并提示用户可手动选择', async () => {
  const db = createExperimentDatabase('demo-fail:' + crypto.randomUUID())
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
  const app = open(db, 'basic-image-processing', canny)
  try {
    await vi.waitFor(() => expect(app.wrapper.find('[role="alert"]').exists()).toBe(true))
    expect(app.wrapper.get('[role="alert"]').text()).toContain('默认样例加载失败')
    expect(app.button('运行全部').attributes('disabled')).toBeDefined()
    expect(app.button('选择素材').attributes('disabled')).toBeUndefined()
  } finally {
    app.wrapper.unmount()
    await db.close()
  }
})
