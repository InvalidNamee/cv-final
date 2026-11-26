import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, expect, test, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import AppShell from './AppShell.vue'
import { createWorkbenchRouter } from './router'
import { ALGORITHMS } from '../features/classic-processing/algorithms'

afterEach(() => vi.unstubAllGlobals())

async function mountShell(path = '/') {
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const router = createWorkbenchRouter(createMemoryHistory())
  await router.push(path)
  const wrapper = mount(AppShell, { global: { plugins: [router, PrimeVue] } })
  await flushPromises()
  return { wrapper, router }
}

test('首页进入经典实验，导航标明当前页', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell()
  await wrapper.get('a.p-button[href="/experiments/classic"]').trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('classic'))
  expect(wrapper.get('a[aria-current="page"]:not(.brand)').text()).toBe('经典实验')
  await router.push('/about')
  await flushPromises()
  expect(wrapper.get('main').text()).toContain('Canny')
  wrapper.unmount()
})

test('未知地址提供可用的返回首页入口', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell('/missing')
  expect(wrapper.get('main h1').text()).toBe('找不到页面')
  await wrapper.get('main a').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.name).toBe('home')
  wrapper.unmount()
})

test.each([
  [() => Promise.resolve(Response.json({ status: 'ok' })), '后端已连接'],
  [() => Promise.reject(new Error('网络错误')), '无法连接后端'],
  [() => Promise.resolve(new Response(null, { status: 503 })), '无法连接后端'],
  [() => Promise.resolve(Response.json({ status: 'unknown' })), '无法连接后端'],
] as const)('健康检查显示 %s 的真实状态', async (request, expected) => {
  const fetchMock = vi.fn(request)
  vi.stubGlobal('fetch', fetchMock)
  const { wrapper } = await mountShell()
  expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.any(Object))
  expect(wrapper.get('[role="status"]').text()).toBe(expected)
  wrapper.unmount()
})

test('首页说明使用步骤，实验卡片列出方法与入口', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell()
  const steps = wrapper.findAll('.steps h3').map(item => item.text())
  expect(steps).toEqual(['选择素材', '设置方法与参数', '对照结果'])
  expect(wrapper.find('.cv-pipeline').exists()).toBe(true)

  const card = wrapper.get('.experiment')
  expect(card.get('h3').text()).toBe('经典实验')
  expect(card.findAll('.methods li').map(item => item.text())).toEqual(
    Object.values(ALGORITHMS).map(({ name, call }) => `${name}${call}`),
  )
  expect(card.get('a.p-button').attributes('href')).toBe('/experiments/classic')
  wrapper.unmount()
})

test('关于页列出每种方法的用途和库调用', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell('/about')
  const rows = wrapper.findAll('.method-table tbody tr').map(row => row.findAll('th, td').map(cell => cell.text()))
  expect(rows).toEqual(Object.values(ALGORITHMS).map(({ name, purpose, call }) => [name, purpose, call]))
  expect(wrapper.get('a[href="https://github.com/InvalidNamee/cv-final"]').text()).toBe('GitHub 仓库')
  wrapper.unmount()
})
