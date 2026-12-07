import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, expect, test, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import AppShell from '../../src/app/AppShell.vue'
import { createWorkbenchRouter } from '../../src/app/router'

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
  await flushPromises()
  expect(wrapper.get('main h1').text()).toBe('Canny 边缘检测')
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
  expect(steps).toEqual(['选择素材', '选择实验并调整参数', '对照结果'])

  const cards = wrapper.findAll('.experiment')
  expect(cards.map(card => card.get('h3').text())).toEqual(['经典实验', '基础图像处理', '特征提取与表示'])
  const card = cards[0]
  expect(card.findAll('.methods li').map(item => item.text())).toEqual(['Canny 边缘检测cv.Canny'])
  expect(card.get('a.p-button').attributes('href')).toBe('/experiments/classic')
  expect(cards[1].findAll('.methods li').map(item => item.text())).toEqual([
    '颜色空间转换cv.cvtColor', '中值滤波cv.medianBlur', '边缘与导数响应cv.filter2D', '积分图cv.integral',
  ])
  expect(cards[2].findAll('.methods li').map(item => item.text())).toEqual([
    'Harris 角点cv.cornerHarris', 'ORB 特征cv.ORB', 'Gabor 滤波器组cv.filter2D', 'K-Means 聚类cv.kmeans',
  ])
  wrapper.unmount()
})

test('关于页列出每种方法的用途和库调用', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell('/about')
  const rows = wrapper.findAll('.method-table tbody tr').map(row => row.findAll('th, td').map(cell => cell.text()))
  expect(rows).toContainEqual(['Canny 边缘检测', '从图像或选定的视频帧提取边缘', 'cv.Canny'])
  expect(rows).toContainEqual(['颜色空间转换', '在灰度、RGB 和 HSV 之间转换', 'cv.cvtColor'])
  expect(rows).toContainEqual(['Harris 角点', '按角点响应选择关键点', 'cv.cornerHarris'])
  expect(rows).toContainEqual(['K-Means 聚类', '把特征样本归入 K 个中心', 'cv.kmeans'])
  expect(wrapper.get('#experiments').text()).toContain('本期未接入 LBP')
  expect(wrapper.get('#workflow').text()).toContain('浏览器使用 OpenCV.js')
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
  expect(links[4].attributes('aria-current')).toBe('page')
  expect(line.attributes('style')).toContain('translateX(412px)')
  await links[1].trigger('pointerenter', { pointerType: 'touch' })
  expect(links[1].attributes('data-preview')).toBeUndefined()
  localStorage.removeItem('cv-reduce-motion')
  wrapper.unmount()
})

test('界面沿用衬线标题与系统无衬线正文，仅代码使用等宽字体且无网络字体请求', () => {
  const css = readFileSync(resolve('src/app/base.css'), 'utf8')
  const html = readFileSync(resolve('index.html'), 'utf8')
  expect(css).toContain('--font-serif: Georgia, "Songti SC", "STSong", serif;')
  expect(css).toContain('--font-sans: system-ui,')
  expect(css).toContain('code, pre { font-family: var(--font-mono); }')
  expect(css).toContain('.display-title { font: 600 var(--text-display)/1.2 var(--font-serif);')
  expect(css).toContain('.page-title { font: 600 var(--text-title)/1.3 var(--font-serif); }')
  expect(css).toContain('.numeric { font-variant-numeric: tabular-nums; }')
  expect(css).not.toMatch(/@font-face|https?:\/\//)
  expect(html).not.toMatch(/https?:\/\//)
})
