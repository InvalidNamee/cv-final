import 'fake-indexeddb/auto'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, expect, test, vi } from 'vitest'
import { cachePrefix, currentKey, scopedCacheKey } from '../../src/core/data/experimentCache'
import { createExperimentDatabase } from '../../src/core/data/experimentDatabase'
import CacheManagement from '../../src/workspace/toolbar/CacheManagement.vue'

afterEach(() => vi.restoreAllMocks())

const algorithms = [
  { id: 'canny', name: 'Canny 边缘检测' },
  { id: 'gaussian', name: '高斯平滑' },
  { id: 'fast', name: 'FAST 角点检测' },
]
const matrix = (bytes: number) => ({
  kind: 'opencv-mat', rows: 1, cols: bytes, type: 0,
  schema: { type: 'matrix' }, bytes: new Uint8Array(bytes),
})

async function setup() {
  const database = createExperimentDatabase('cache-ui:' + crypto.randomUUID())
  const cannyKey = scopedCacheKey('canny', 0, 'smooth')
  const gaussianKey = scopedCacheKey('gaussian', 0, 'smooth')
  const currentEdge = currentKey('canny', 'edge-detection', 'input', '1', 'cpu')
  const currentBasic = currentKey('canny', 'basic-image-processing', 'input', '1', 'cpu')
  await database.write([
    [cannyKey, { output: 'canny-mat', shared: 'shared-mat' }],
    [gaussianKey, { output: 'gaussian-mat', shared: 'shared-mat' }],
    [currentEdge, { output: 'canny-mat' }], [currentBasic, { output: 'shared-mat' }],
    ['artifact:canny-mat', matrix(16)], ['artifact:gaussian-mat', matrix(32)], ['artifact:shared-mat', matrix(8)],
    ['artifact:blob:input', { kind: 'blob', schema: { type: 'image' }, blob: new Blob(['input']) }],
    ['user-sample:v2:input', { name: '用户素材', artifactId: 'blob:input' }],
    ['parameters:canny', { low: 80, high: 150 }],
  ])
  return { database, cannyKey, gaussianKey, currentEdge, currentBasic }
}

function open(database: ReturnType<typeof createExperimentDatabase>) {
  const wrapper = mount(CacheManagement, { props: { database, algorithms }, global: { plugins: [PrimeVue] } })
  const button = (label: string) => wrapper.get('button[aria-label="' + label + '"]')
  const checkbox = (id: string) => wrapper.get('input[type="checkbox"][value="' + id + '"]')
  const row = (id: string) => checkbox(id).element.closest('label')!.textContent!
  return { wrapper, button, checkbox, row }
}

test('缓存列表按实验计数，可取消选择并仅清理所选实验的所有分类状态', async () => {
  const { database, cannyKey, gaussianKey, currentEdge, currentBasic } = await setup()
  const { wrapper, button, checkbox, row } = open(database)
  try {
    await vi.waitFor(() => expect(row('canny')).toContain('3 项 · 24 B'))
    expect(row('gaussian')).toContain('1 项 · 40 B')
    expect(row('fast')).toContain('无缓存')
    expect(checkbox('canny').classes()).toContain('wb-checkbox')
    expect(checkbox('fast').attributes('disabled')).toBeDefined()
    expect(button('清理所选实验').attributes('disabled')).toBeDefined()

    await checkbox('canny').setValue(true)
    await checkbox('gaussian').setValue(true)
    await button('取消选择').trigger('click')
    expect((checkbox('canny').element as HTMLInputElement).checked).toBe(false)
    expect((checkbox('gaussian').element as HTMLInputElement).checked).toBe(false)
    expect(await database.read(cannyKey)).toBeDefined()
    expect(await database.read(gaussianKey)).toBeDefined()

    await checkbox('canny').setValue(true)
    await button('清理所选实验').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[role="status"]').text()).toBe('所选实验缓存已清理'))
    expect(row('canny')).toContain('无缓存')
    expect(row('gaussian')).toContain('1 项 · 40 B')
    expect(button('清理所选实验').attributes('disabled')).toBeDefined()
    expect(await database.entries(cachePrefix('canny'))).toEqual([])
    expect(await database.read(currentEdge)).toBeUndefined()
    expect(await database.read(currentBasic)).toBeUndefined()
    expect(await database.read('artifact:canny-mat')).toBeUndefined()
    expect(await database.read(gaussianKey)).toBeDefined()
    expect(await database.read('artifact:gaussian-mat')).toBeDefined()
    expect(await database.read('artifact:shared-mat')).toBeDefined()
    expect(await database.read('user-sample:v2:input')).toMatchObject({ name: '用户素材' })
    expect(await database.read('artifact:blob:input')).toBeDefined()
    expect(await database.read('parameters:canny')).toEqual({ low: 80, high: 150 })
  } finally { wrapper.unmount(); await database.close() }
})

test('清理期间禁止重复操作，失败保留选择与缓存并允许重试', async () => {
  const { database, cannyKey } = await setup()
  const { wrapper, button, checkbox, row } = open(database)
  try {
    await vi.waitFor(() => expect(row('canny')).toContain('3 项'))
    let rejectClear!: (error: Error) => void
    const atomic = vi.spyOn(database, 'atomic').mockImplementationOnce(() => new Promise((_resolve, reject) => {
      rejectClear = reject
    }))
    await checkbox('canny').setValue(true)
    await button('清理所选实验').trigger('click')
    expect(atomic).toHaveBeenCalledOnce()
    expect(wrapper.findAll('input[type="checkbox"]').every(input => input.attributes('disabled') !== undefined)).toBe(true)
    for (const label of ['清理所选实验', '取消选择', '刷新缓存列表']) expect(button(label).attributes('disabled')).toBeDefined()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    rejectClear(new Error('storage unavailable'))
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('清理失败')
    expect((checkbox('canny').element as HTMLInputElement).checked).toBe(true)
    expect(await database.read(cannyKey)).toBeDefined()
    expect(button('清理所选实验').attributes('disabled')).toBeUndefined()
    await button('清理所选实验').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('[role="status"]').exists()).toBe(true))
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(await database.read(cannyKey)).toBeUndefined()
  } finally { wrapper.unmount(); await database.close() }
})

test('缓存列表读取失败后可刷新重试并清除过期错误', async () => {
  const { database } = await setup()
  vi.spyOn(database, 'entries').mockRejectedValueOnce(new Error('read unavailable'))
  const { wrapper, button, row } = open(database)
  try {
    await vi.waitFor(() => expect(wrapper.find('[role="alert"]').exists()).toBe(true))
    expect(wrapper.get('[role="alert"]').text()).toContain('无法读取缓存')
    await button('刷新缓存列表').trigger('click')
    await vi.waitFor(() => expect(row('canny')).toContain('3 项'))
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  } finally { wrapper.unmount(); await database.close() }
})
