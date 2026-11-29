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
  const wrapper = mount(AppShell, { attachTo: document.body, global: { plugins: [router, PrimeVue] } })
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
  const sections = wrapper.findAll('.document section[id]')
  expect(wrapper.findAll('.contents a').map(link => [link.attributes('href'), link.text()])).toEqual(
    sections.map(section => [`#${section.attributes('id')}`, section.get('h2').text()]),
  )
  wrapper.unmount()
})

test('关于页目录跟随锚点点击、正文滚动和页底', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell('/about')
  const list = wrapper.get('.contents-list')
  const links = list.findAll('a')
  const line = list.get<HTMLElement>('.contents-line').element
  vi.spyOn(list.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 160, 152))
  links.forEach((link, index) => {
    vi.spyOn(link.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(1, 100 + index * 40, 160, 32))
  })
  const current = () => wrapper.get('.contents [aria-current="location"]').attributes('href')
  expect(current()).toBe('#overview')

  await links[1].trigger('pointerenter', { pointerType: 'mouse' })
  expect(line.style.transform).toBe('translateY(40px)')
  expect(line.style.height).toBe('32px')
  expect(current()).toBe('#overview')
  await links[1].trigger('pointerleave')
  expect(line.style.transform).toBe('translateY(40px)')
  await links[2].trigger('pointerenter', { pointerType: 'mouse' })
  expect(line.style.transform).toBe('translateY(80px)')
  await list.trigger('pointerleave')
  expect(line.style.transform).toBe('translateY(0px)')

  await links[3].trigger('pointerenter', { pointerType: 'touch' })
  expect(line.style.transform).toBe('translateY(0px)')
  expect(current()).toBe('#overview')
  const anchor = wrapper.get<HTMLAnchorElement>('.contents a[href="#source"]')
  anchor.element.addEventListener('click', event => event.preventDefault(), { once: true })
  await anchor.trigger('click')
  expect(current()).toBe('#source')
  expect(line.style.transform).toBe('translateY(120px)')

  vi.spyOn(wrapper.get('.site-header').element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 56))
  wrapper.findAll('.document section[id]').forEach((section, index) => {
    vi.spyOn(section.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, index * 300 - 275))
  })
  const scroll = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(275)
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(500 + window.innerHeight)
  window.dispatchEvent(new Event('scroll'))
  await wrapper.vm.$nextTick()
  expect(current()).toBe('#workflow')
  expect(line.style.transform).toBe('translateY(40px)')

  scroll.mockReturnValue(500)
  window.dispatchEvent(new Event('scroll'))
  await wrapper.vm.$nextTick()
  expect(current()).toBe('#source')
  expect(line.style.transform).toBe('translateY(120px)')
  wrapper.unmount()
  vi.restoreAllMocks()
})

test.each(['/', '/about', '/experiments/classic', '/missing'])('路径 %s 显示公共页脚', async (path) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell(path)
  const footer = wrapper.get('footer.site-footer')
  expect(footer.get('span').text()).toBe('计算机视觉实验平台 · 《计算机视觉》课程项目')
  expect(footer.findAll('a').map(link => [link.text(), link.attributes('href')])).toEqual([
    ['关于', '/about'], ['GitHub', 'https://github.com/InvalidNamee/cv-final'],
  ])
  wrapper.unmount()
})

test('页脚的关于与 GitHub 使用相同的纯文字链接样式', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell('/about')
  const links = wrapper.get('footer').findAll('a.footer-link')
  expect(links.map(link => [link.text(), link.attributes('href'), link.element.childElementCount])).toEqual([
    ['关于', '/about', 0], ['GitHub', 'https://github.com/InvalidNamee/cv-final', 0],
  ])
  expect(links[0].attributes('aria-current')).toBe('page')
  wrapper.unmount()
})

test('关于页的源代码章节保留仓库卡片', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell('/about')
  const card = wrapper.get('#source .p-card')
  expect(card.find('.pi-github').exists()).toBe(true)
  expect(card.text()).toContain('InvalidNamee/cv-final')
  expect(card.get('a[href="https://github.com/InvalidNamee/cv-final"]').text()).toBe('查看仓库')
  wrapper.unmount()
})

test('导航预览不改变当前页，离开与切页后跟随真实路由', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell()
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const links = wrapper.findAll('.nav-link')
  links.forEach((link, index) => {
    vi.spyOn(link.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(index * 100, 0, 80, 50))
  })
  const line = wrapper.get('.nav-line')
  await links[1].trigger('pointerenter', { pointerType: 'mouse' })
  expect(links[1].attributes('data-preview')).toBeDefined()
  expect(links[0].attributes('aria-current')).toBe('page')
  expect(line.attributes('style')).toContain('translateX(112px)')
  await links[1].trigger('pointerleave')
  expect(links[1].attributes('data-preview')).toBeDefined()
  expect(line.attributes('style')).toContain('translateX(112px)')
  await links[2].trigger('pointerenter', { pointerType: 'mouse' })
  expect(line.attributes('style')).toContain('translateX(212px)')
  await wrapper.get('[role="menubar"]').trigger('pointerleave')
  expect(links[2].attributes('data-preview')).toBeUndefined()
  expect(line.attributes('style')).toContain('translateX(12px)')

  await wrapper.get<HTMLInputElement>('[role="switch"]').setValue(true)
  expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(true)
  await router.push('/about')
  expect(links[2].attributes('aria-current')).toBe('page')
  expect(line.attributes('style')).toContain('translateX(212px)')
  await links[1].trigger('pointerenter', { pointerType: 'touch' })
  expect(links[1].attributes('data-preview')).toBeUndefined()
  localStorage.removeItem('cv-reduce-motion')
  wrapper.unmount()
})
