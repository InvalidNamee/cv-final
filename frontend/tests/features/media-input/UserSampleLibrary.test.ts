import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ExperimentDatabase } from '../../../src/core/data/experimentDatabase'
import type { UserSample } from '../../../src/samples/storage/userSamples'
import UserSampleLibrary from '../../../src/samples/ui/UserSampleLibrary.vue'

const mocked = vi.hoisted(() => ({ list: vi.fn(), thumbnail: vi.fn(), touch: vi.fn() }))
vi.mock('../../../src/samples/storage/userSamples', () => ({ createUserSamples: () => mocked }))
const database = {} as ExperimentDatabase

function sample(id: number): UserSample {
  return {
    id: 'sample-' + id, name: '素材 ' + id, tags: [], relations: [], metadata: {}, lastUsedAt: 100 - id,
    resources: [{ id: 'image', type: 'image', artifactId: 'artifact-' + id,
      metadata: id === 1 ? { source: 'video-frame', sourceName: '本地视频', time: 1.25 } : { source: 'local-file' } }],
  }
}
const open = (extra = {}) => mount(UserSampleLibrary, {
  props: { database, categoryId: 'A', ...extra }, global: { plugins: [PrimeVue] },
})

beforeEach(() => {
  mocked.list.mockResolvedValue(Array.from({ length: 25 }, (_, i) => sample(i + 1)))
  mocked.thumbnail.mockImplementation(async (id: string) => new Blob([id], { type: 'image/jpeg' }))
  let sequence = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:preview-' + ++sequence)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

test('只加载当前12项预览，分页不更新使用时间并释放离页URL', async () => {
  const wrapper = open()
  await flushPromises()
  expect(wrapper.findAll('.user-card')).toHaveLength(12)
  expect(mocked.thumbnail).toHaveBeenCalledTimes(12)
  expect(wrapper.text()).toContain('第 1 / 3 页 · 共 25 项')
  expect(wrapper.text()).toContain('本地视频 · 1.25 s')
  await wrapper.get('button[aria-label="下一页素材"]').trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.user-card')[0].attributes('aria-label')).toBe('素材 13')
  expect(mocked.thumbnail).toHaveBeenCalledTimes(24)
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(12)
  expect(mocked.touch).not.toHaveBeenCalled()
  await wrapper.findAll('.user-card')[0].trigger('click')
  expect(wrapper.emitted('choose')).toEqual([['sample-13']])
  expect(mocked.touch).not.toHaveBeenCalled()
  wrapper.unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(24)
})

test('迟到的预览不覆盖新页，关闭后不再创建URL', async () => {
  const waiting: (() => void)[] = []
  mocked.thumbnail.mockImplementation((id: string) => new Promise<Blob>(resolve => waiting.push(() => resolve(new Blob([id])))))
  const wrapper = open()
  await flushPromises()
  await wrapper.get('button[aria-label="下一页素材"]').trigger('click')
  await flushPromises()
  for (const finish of waiting.slice(0, 12)) finish()
  await flushPromises()
  expect(wrapper.findAll('img')).toHaveLength(0)
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  wrapper.unmount()
  for (const finish of waiting.slice(12)) finish()
  await flushPromises()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

test('不可预览或不兼容单项不可选，其他项和名称仍可使用', async () => {
  mocked.thumbnail.mockImplementation(async (id: string) => {
    if (id === 'sample-1') throw new Error('损坏')
    return new Blob([id])
  })
  const wrapper = open({ compatible: (item: UserSample) => item.id === 'sample-2' ? '图像尺寸超过限制' : undefined })
  await flushPromises()
  const cards = wrapper.findAll('.user-card')
  expect(cards[0].attributes('disabled')).toBeDefined()
  expect(cards[0].text()).toContain('预览不可用')
  expect(cards[1].attributes('disabled')).toBeDefined()
  expect(cards[1].text()).toContain('图像尺寸超过限制')
  expect(cards[2].attributes('disabled')).toBeUndefined()
  expect(cards[2].element.tagName).toBe('BUTTON')
  expect(cards[2].attributes('aria-label')).toBe('素材 3')
  wrapper.unmount()
})

test('空素材库无分页，读取失败可重试', async () => {
  mocked.list.mockRejectedValueOnce(new Error('无法读取')).mockResolvedValue([])
  const wrapper = open()
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('无法读取已保存素材')
  await wrapper.get('button[aria-label="重试读取素材"]').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('导入的图片和选定视频帧会显示在这里')
  expect(wrapper.find('[aria-label="用户素材分页"]').exists()).toBe(false)
  wrapper.unmount()
})
