// Development-only browser acceptance harness. Vite's production entry does not include this page.
import { createApp, nextTick, h, reactive, ref } from 'vue'
import PrimeVue from 'primevue/config'
import { createExperimentDatabase } from '../src/core/data/experimentDatabase'
import { cacheGeneration, cachePrefix, clearExperimentCaches, currentPrefix, onCacheCleared, scopedCacheKey, writeExperiment } from '../src/core/data/experimentCache'
import { migrateExperimentData } from '../src/core/data/experimentMigration'
import { createUserSamples } from '../src/samples/storage/userSamples'
import { legacyMedia } from '../tests/fixtures/legacyMedia'
import type { SavedRun } from '../src/core/execution/runJournal'
import { projectPipeline } from '../src/core/pipeline/projection'
import { pipelineRegistry, pipelineRegistrations } from '../src/app/pipelineRegistry'
import { createPipelineRegistry } from '../src/core/registry/registry'
import { createRunJournal } from '../src/core/execution/runJournal'
import { createRunManager } from '../src/core/execution/runManager'
import { createParameterStore } from '../src/core/parameters/parameter-store'
import { openCvArtifactCodec } from '../src/executors/opencv/persistence'
import PipelineGraph from '../src/workspace/pipeline/PipelineGraph.vue'
import { createDataStore } from '../src/core/data/store'
import UserSampleLibrary from '../src/samples/ui/UserSampleLibrary.vue'
import type { DataRef } from '../src/core/schema/data'
import type { OperationState } from '../src/core/schema/execution'
import '../src/app/base.css'

const database = createExperimentDatabase('cv-workbench-acceptance')
const output = document.querySelector<HTMLPreElement>('#result')!
const event = document.querySelector<HTMLElement>('#event')!
onCacheCleared(database, ({ ids }) => { event.textContent = '收到跨页失效通知：' + ids.join(',') })
const plan = pipelineRegistry.resolve('canny', 'opencv-wasm')
const previewStore = createDataStore()
const graphState = reactive<{ refs: Record<string, DataRef>; states: Record<string, OperationState> }>({ refs: {}, states: {} })
createApp({ render: () => h(PipelineGraph, { projection: projectPipeline(plan), registry: pipelineRegistry, store: previewStore, ...graphState }) }).mount('#graph')
const libraryRevision = ref(0)
createApp({ render: () => h(UserSampleLibrary, { database, refreshKey: libraryRevision.value,
  onChoose: async id => { await createUserSamples(database).touch(id); libraryRevision.value++ },
}) }).use(PrimeVue).mount('#library')
document.querySelector('#recent')!.addEventListener('click', () => { libraryRevision.value++ })
document.querySelector('#states')!.addEventListener('click', () => {
  graphState.states = { 'to-gray': { status: 'failed', message: '验收错误' }, 'smooth-image': { status: 'running' } }
  const owner = previewStore.createOwner('broken-preview')
  graphState.refs = { original: previewStore.put(owner, { schema: plan.data.get('original')!.schema, value: new Blob(['invalid image']) }) }
})
function assert(condition: unknown, description: string) { if (!condition) throw new Error(description); return description + '：通过' }
const computed = { kind: 'opencv-mat', rows: 1, cols: 1, type: 0, bytes: new Uint8Array([42]), schema: { type: 'matrix' } }
const saved = (id: string, algorithmId: string, sampleId: string, createdAt: number): SavedRun => ({
  id, algorithmId, sampleId, createdAt, sampleName: '旧素材', algorithmVersion: '1', executorId: 'cpu', executorLabel: '浏览器 CPU',
  categoryId: algorithmId, tabId: 'old', status: 'partial', parameters: { low: 80 }, operationParameters: {},
  inputArtifacts: {}, parameterLabels: {}, operationLabels: {}, inputs: [], outputs: [],
  steps: [{ operationId: 'conv', label: '卷积', startedAt: 1, status: 'succeeded', views: [], artifacts: { output: 'shared' } }],
})
document.querySelector('#suite')!.addEventListener('click', async () => {
  output.textContent = '验证中…'
  const lines: string[] = []
  try {
    // Reset this disposable harness database through the same atomic API under test.
    await database.mutate([], (await database.entries('')).map(([key]) => key))
    const a = legacyMedia('old-a', '用户图片A', { source: 'local-file' }, 'input')
    const duplicate = legacyMedia('old-duplicate', '重复图片', { source: 'local-file' }, 'input')
    const frame = legacyMedia('frame', '甲视频帧', { source: 'video-frame', sourceName: '甲.mp4', time: 1.25 }, 'frame')
    const otherFrame = legacyMedia('other-frame', '乙视频帧', { source: 'video-frame', sourceName: '乙.mp4', time: 1.25 }, 'frame')
    const demo = legacyMedia('demo', '示例图像', { source: 'asset', asset: 'canny-shapes' })
    const broken = legacyMedia('broken', '不可读产物')
    const blob = await (await fetch('/samples/canny-shapes.png')).blob()
    await database.write([
      [a.entry[0], { ...a.entry[1], blob }], [frame.entry[0], { ...frame.entry[1], blob }], [demo.entry[0], { ...demo.entry[1], blob }],
      ['category-sample:A:a', a.sample], ['category-sample:B:duplicate', duplicate.sample], ['sample:frame', frame.sample],
      ['sample:other-frame', otherFrame.sample], ['sample:demo', demo.sample], ['sample:broken', broken.sample],
      ['category-selected:A', a.sample.id], ['category-selected:B', frame.sample.id],
      ['history:old', saved('old', 'A', a.sample.id, 10)], ['history:new', saved('new', 'A', duplicate.sample.id, 20)],
      ['history:B', saved('other', 'B', frame.sample.id, 30)], ['cache:old', { output: 'shared' }], ['artifact:shared', computed],
    ])
    await migrateExperimentData(database)
    const library = createUserSamples(database), all = await library.list()
    lines.push(assert(all.length === 4 && (await database.list('demo-sample:v2:')).length === 1, '同图合并，双来源帧分开，demo独立'))
    const frames = all.filter(item => item.resources[0].metadata.source === 'video-frame')
    lines.push(assert(frames.length === 2 && frames.every(item => item.resources[0].metadata.time === 1.25), '保留帧来源与时间'))
    const image = all.find(item => item.name === '重复图片')!
    await library.thumbnail(image.id)
    const before = await library.list()
    await clearExperimentCaches(database, ['A'])
    lines.push(assert((await database.list(currentPrefix('A'))).length === 0 && (await database.list(cachePrefix('B'))).length === 1
      && JSON.stringify(before) === JSON.stringify(await library.list()), '按实验清理保留B、用户排序和缩略图'))
    await migrateExperimentData(database)
    lines.push(assert((await database.list(cachePrefix('A'))).length === 0, '迁移重入不复活A'))
    const other = createExperimentDatabase(database.name), generation = await cacheGeneration(other, 'A')
    await clearExperimentCaches(database, ['A'])
    let rejected = false
    try { await writeExperiment(other, 'A', generation, [['artifact:late', computed]]) } catch { rejected = true }
    lines.push(assert(rejected && !await database.read('artifact:late'), '另一连接迟到提交被拒绝'))
    await writeExperiment(other, 'B', 0, [[scopedCacheKey('B', 0, 'continue'), { output: 'shared' }]])
    lines.push(assert((await database.list(cachePrefix('B'))).length === 2, '未清理实验继续写入'))
    const retry = createExperimentDatabase('cv-workbench-acceptance-retry')
    await retry.mutate([['history:retry', saved('retry', 'retry', a.sample.id, 10)]], ['experiment-migration:v2'])
    const atomic = retry.atomic
    retry.atomic = () => Promise.reject(new Error('模拟存储拒绝'))
    try { await migrateExperimentData(retry) } catch { /* Expected; verify the retained source below. */ }
    lines.push(assert(!!await retry.read('history:retry') && !await retry.read('experiment-migration:v2'), '写入失败保留旧批次，不提交完成标记'))
    retry.atomic = atomic
    await migrateExperimentData(retry)
    lines.push(assert(!await retry.read('history:retry') && (await retry.list(currentPrefix('retry'))).length === 1, '失败后重试完成'))
    await database.write([['history:paused', saved('paused', 'paused-A', image.id, 40)]])
    const entries = database.entries
    let resume!: () => void, entered!: () => void
    const waiting = new Promise<void>(resolve => { entered = resolve })
    database.entries = async <T>(prefix: string) => { const rows = await entries<T>(prefix); if (prefix === 'history:') { entered(); await new Promise<void>(resolve => { resume = resolve }) } return rows }
    const migration = migrateExperimentData(database)
    await waiting; await clearExperimentCaches(other, ['paused-A']); resume(); await migration
    database.entries = entries
    lines.push(assert(!(await database.list(currentPrefix('paused-A'))).length, '暂停迁移→清理→继续不回填'))
    await retry.close(); await other.close()
    output.textContent = lines.join('\n')
    libraryRevision.value++
  } catch (error) { output.textContent = lines.join('\n') + '\n失败：' + String(error) }
})
document.querySelector('#clear')!.addEventListener('click', () => { void clearExperimentCaches(database, ['A']) })
document.querySelector('#touch')!.addEventListener('click', async () => {
  const canvas = document.querySelector<HTMLElement>('.canvas-viewport')!, surface = document.querySelector<HTMLElement>('.canvas-surface')!
  const originalCapture = canvas.setPointerCapture, originalRelease = canvas.releasePointerCapture
  // Synthetic pointers have no OS capture lease. The component's geometry handlers still run in Chrome.
  canvas.setPointerCapture = () => {}; canvas.releasePointerCapture = () => {}
  const rect = canvas.getBoundingClientRect()
  const pointer = (type: string, pointerId: number, x: number) => canvas.dispatchEvent(new PointerEvent(type, {
    pointerId, pointerType: 'touch', button: 0, clientX: rect.x + x, clientY: rect.y + 100, bubbles: true,
  }))
  try {
    const before = surface.dataset.offsetX
    pointer('pointerdown', 1, 100); pointer('pointermove', 1, 150); pointer('pointerup', 1, 150); await nextTick()
    const moved = surface.dataset.offsetX !== before, scale = Number(surface.dataset.scale)
    pointer('pointerdown', 1, 100); pointer('pointerdown', 2, 200); pointer('pointermove', 2, 280)
    pointer('pointerup', 1, 100); pointer('pointerup', 2, 280); await nextTick()
    output.textContent = assert(moved && Number(surface.dataset.scale) > scale, 'Chrome合成触屏：单指平移、双指缩放')
  } catch (error) { output.textContent = String(error) }
  finally { canvas.setPointerCapture = originalCapture; canvas.releasePointerCapture = originalRelease }
})

document.querySelector('#cpu')!.addEventListener('click', async () => {
  output.textContent = '正在加载本机CPU资源…'
  const testDatabase = createExperimentDatabase('cv-workbench-cpu:' + crypto.randomUUID())
  const store = createDataStore(), owner = store.createOwner('sample')
  let registration: ServiceWorkerRegistration | undefined
  const managers: ReturnType<typeof createRunManager>[] = []
  try {
    registration = await navigator.serviceWorker.register('./offline-worker.js', { scope: '/acceptance/' })
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
    })
    const blob = await (await fetch('/samples/canny-shapes.png')).blob()
    let active = 'A'
    const calls: Record<string, number> = { A: 0, B: 0 }
    const registry = createPipelineRegistry({ ...pipelineRegistrations, executors: pipelineRegistrations.executors.map(executor => ({
      ...executor, implementations: executor.implementations.map(implementation => ({ ...implementation,
        invoke: call => { calls[active]++; return implementation.invoke(call) },
      })),
    })) })
    const a = registry.resolve('canny', 'opencv-wasm')
    const b = registry.resolve(pipelineRegistrations.algorithms.find(algorithm => algorithm.name === '高斯平滑')!.id, 'opencv-wasm')
    const dataRef = store.put(owner, { schema: a.data.get('original')!.schema, value: blob })
    const input = { owner, sample: { id: 'cpu-fixture', name: '本机图像', metadata: {}, tags: [], relations: [], resources: [{
      id: 'image', role: 'image', type: 'image', schema: a.data.get('original')!.schema, dataRef, metadata: { source: 'local-file' },
    }] } }
    const journal = createRunJournal(testDatabase, openCvArtifactCodec, () => { throw new Error('验收数据保存失败') })
    const managerA = createRunManager(registry, store, 'opencv-wasm', () => {}, journal)
    const managerB = createRunManager(registry, store, 'opencv-wasm', () => {}, journal)
    managers.push(managerA, managerB)
    const run = async (label: string, manager: typeof managerA, pipeline: typeof a) => {
      active = label
      const outcome = await manager.start(pipeline, input, createParameterStore(pipeline).snapshot())
      assert(outcome.status === 'succeeded' && outcome.executorLabel.includes('CPU'), '浏览器CPU运行')
    }
    await run('A', managerA, a); await run('B', managerB, b)
    const before = { ...calls }
    await clearExperimentCaches(testDatabase, ['canny'])
    managerA.clear()
    await run('A', managerA, a); await run('B', managerB, b)
    output.textContent = [
      assert(calls.A === before.A * 2 && before.A > 0, `Canny实际重算 ${before.A}→${calls.A} 次算子`),
      assert(calls.B === before.B && before.B > 0, `高斯仍复用 ${before.B}→${calls.B} 次算子`),
      assert(!!navigator.serviceWorker.controller, '外网阻断已生效，本机资源加载成功'),
      '执行环境：浏览器 CPU；GPU：不适用',
    ].join('\n')
  } catch (error) { output.textContent = '失败：' + String(error) }
  finally { managers.forEach(manager => manager.clear()); store.release(owner); await testDatabase.close(); await registration?.unregister() }
})
