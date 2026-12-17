import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { afterEach, expect, test, vi } from 'vitest'
import { createMemoryHistory } from 'vue-router'
import AppShell from '../../src/app/AppShell.vue'
import ExperimentCard from '../../src/pages/home/ExperimentCard.vue'
import { createWorkbenchRouter, experimentRoutes } from '../../src/app/router'

afterEach(() => vi.unstubAllGlobals())

test('导航和标签页共用取景之眼，图标不重复朗读品牌名', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell()
  const icon = wrapper.get('.brand img')
  const html = new DOMParser().parseFromString(readFileSync(resolve('index.html'), 'utf8'), 'text/html')
  expect(icon.attributes('src')).toBe('/viewfinder.svg')
  expect(icon.attributes('alt')).toBe('')
  expect(html.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(icon.attributes('src'))
  wrapper.unmount()
})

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

test('首页进入基础图像处理，导航标明当前页', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell()
  await wrapper.get('a.p-button[href="/experiments/basic"]').trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/experiments/basic/color-space'))
  expect(router.currentRoute.value.name).toBe('basic-algorithm')
  expect(wrapper.get('a[aria-current="page"]:not(.brand)').text()).toBe('基础图像处理')
  await flushPromises()
  expect(wrapper.get('main h1').text()).toBe('颜色空间转换')
  await router.push('/about')
  await flushPromises()
  expect(wrapper.get('main').text()).toContain('Canny')
  wrapper.unmount()
})

test.each(['/missing', '/experiments/classic', '/experiments/traditional'])('未知地址 %s 提供可用的返回首页入口', async path => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell(path)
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
  expect(cards.map(card => card.get('h3').text())).toEqual(['基础图像处理', '特征提取与匹配', '图像分类', '图像分割', '目标检测', '实时人脸追踪'])
  expect(cards.map(card => card.attributes('href'))).toEqual(experimentRoutes.map(route => route.path))
  expect(cards.map(card => card.get('svg').attributes('data-scene'))).toEqual(experimentRoutes.map(route => route.name))
  expect(wrapper.find('.home a[href="/experiments/traditional"]').exists()).toBe(false)
  for (const [index, card] of cards.entries()) {
    expect(card.element.tagName).toBe('A')
    expect(card.find('a,button').exists()).toBe(false)
    expect(card.findAll('.methods li').length).toBeGreaterThan(0)
    const methods = experimentRoutes[index].meta!.experiment!.methods
    for (const li of card.findAll('.methods li')) expect(methods.some(m => m.name.startsWith(li.text()))).toBe(true)
  }
  wrapper.unmount()
})

test('后端不可达时保留主图和链接，图形实例不共用遮罩', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('offline'))
  vi.stubGlobal('fetch', fetch)
  const { wrapper, router } = await mountShell()
  expect(wrapper.get('figure').text()).toContain('处理示意')
  expect(wrapper.find('[data-scene="hero"] .scan').exists()).toBe(true)
  const ids = wrapper.findAll('.home svg [id]').map(item => item.attributes('id'))
  expect(new Set(ids).size).toBe(ids.length)
  expect(wrapper.findAll('a.experiment')).toHaveLength(6)
  expect(fetch.mock.calls.every(([url]) => url === '/api/health')).toBe(true)
  await wrapper.get('.actions a[href="/about"]').trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('about'))
  wrapper.unmount()
})

test('新增路由无专属插画时仍能打开，保留静态场景和方法名', async () => {
  const router = createWorkbenchRouter(createMemoryHistory())
  await router.push('/')
  const wrapper = mount(ExperimentCard, { props: {
    entry: { ...experimentRoutes[0], name: 'new-lab' },
  }, global: { plugins: [router] } })
  expect(wrapper.get('svg').attributes('data-scene')).toBe('new-lab')
  expect(wrapper.attributes('href')).toBe(experimentRoutes[0].path)
  expect(wrapper.get('.methods').text()).toBeTruthy()
  wrapper.unmount()
})

test('触屏不触发卡片演示，减少动效后静态图和链接仍可用', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell()
  const card = wrapper.get('.experiment')
  await card.trigger('pointerenter', { pointerType: 'touch' })
  expect(card.get('svg').classes()).not.toContain('active')
  await card.trigger('pointerenter', { pointerType: 'mouse' })
  expect(card.get('svg').classes()).toContain('active')
  await card.trigger('pointerleave')
  expect(card.get('svg').classes()).not.toContain('active')
  await wrapper.get<HTMLInputElement>('[role="switch"]').setValue(true)
  expect(document.documentElement.hasAttribute('data-reduced-motion')).toBe(true)
  expect(wrapper.findAll('a.experiment')).toHaveLength(6)
  expect(wrapper.find('.divider').exists()).toBe(true)
  localStorage.removeItem('cv-reduce-motion')
  wrapper.unmount()
})

test('关于页列出每种方法的用途和库调用', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper } = await mountShell('/about')
  const rows = wrapper.findAll('.method-table tbody tr').map(row => row.findAll('th, td').map(cell => cell.text()))
  expect(wrapper.findAll('.scope h3 a').map(link => link.attributes('href'))).toEqual(experimentRoutes.map(entry => entry.path))
  expect(rows).toEqual(experimentRoutes.flatMap(entry => entry.meta!.experiment!.methods.map(m => [m.name, m.purpose, m.call])))
  expect(wrapper.get('#workflow').text()).toContain('本地后端')
  expect(wrapper.get('#workflow').text()).toContain('单步运行')
  expect(wrapper.find('[data-scene]').exists()).toBe(false)
  expect(rows).toContainEqual(['Canny 边缘检测', '追踪梯度、细化和滞后连接', 'cv.Sobel / cv.Canny1'])
  expect(rows).toContainEqual(['颜色空间转换', '在灰度、RGB 和 HSV 之间转换', 'cv.cvtColor'])
  expect(rows).toContainEqual(['Harris 角点', '按角点响应选择关键点', 'cv.cornerHarris'])
  expect(wrapper.get('main').text()).toContain('图像分类')
  expect(rows).toContainEqual(['K-Means 聚类', '把特征样本归入 K 个中心', 'cv.kmeans'])
  expect(rows).toContainEqual(['YOLOv8n', '单阶段三尺度端到端检测', 'ultralytics.YOLO'])
  expect(rows).toContainEqual(['DeepLabV3 (ResNet-50)', 'ASPP 多尺度语义分割', 'torchvision.models.segmentation.deeplabv3_resnet50'])
  expect(wrapper.find('.limits').exists()).toBe(false)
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
  expect(links.at(-1)?.attributes('aria-current')).toBe('page')
  expect(line.attributes('style')).toContain(`translateX(${(links.length - 1) * 100 + 12}px)`)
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

test.each([
  ['/experiments/basic', '/experiments/basic/color-space', '基础图像处理', '颜色空间转换'],
  ['/experiments/features', '/experiments/features/harris', '特征提取与匹配', 'Harris 角点检测'],
  ['/experiments/classification', '/experiments/classification/bow_svm', '图像分类', '视觉词袋 + SVM'],
] as const)('分类入口 %s 重定向到默认算法路由 %s', async (entryPath, targetPath, navLabel, heading) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok', models: [] })))
  const { wrapper, router } = await mountShell(entryPath)
  expect(router.currentRoute.value.path).toBe(targetPath)
  expect(wrapper.get('a[aria-current="page"]:not(.brand)').text()).toBe(navLabel)
  expect(wrapper.get('main h1').text()).toBe(heading)
  wrapper.unmount()
})

test.each([
  ['/experiments/basic/canny', '基础图像处理', 'Canny 边缘检测'],
  ['/experiments/features/sift', '特征提取与匹配', 'SIFT 特征'],
  ['/experiments/classification/resnet18', '图像分类', 'ResNet-18'],
  ['/experiments/classification/googlenet', '图像分类', 'GoogLeNet'],
] as const)('直接访问算法路由 %s 渲染对应算法并高亮导航', async (path, navLabel, heading) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok', models: [] })))
  const { wrapper } = await mountShell(path)
  expect(wrapper.get('a[aria-current="page"]:not(.brand)').text()).toBe(navLabel)
  expect(wrapper.get('main h1').text()).toBe(heading)
  wrapper.unmount()
})

test('点击侧栏算法树更新 URL 并支持浏览器前进与后退', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell('/experiments/basic/color-space')
  expect(wrapper.get('main h1').text()).toBe('颜色空间转换')

  const cannyItem = wrapper.findAll('.p-tree-node-content').find(node => node.text().includes('Canny 边缘检测'))
  expect(cannyItem).toBeDefined()
  await cannyItem!.trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/experiments/basic/canny'))
  await flushPromises()
  expect(wrapper.get('main h1').text()).toBe('Canny 边缘检测')

  router.back()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/experiments/basic/color-space'))
  await flushPromises()
  expect(wrapper.get('main h1').text()).toBe('颜色空间转换')

  router.forward()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/experiments/basic/canny'))
  await flushPromises()
  expect(wrapper.get('main h1').text()).toBe('Canny 边缘检测')
  wrapper.unmount()
})

test.each(['/experiments/basic/not-a-real-algo', '/experiments/features/missing-op', '/experiments/classification/unknown-model'])('非法算法路由 %s 跳转 404 页面', async (path) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'ok' })))
  const { wrapper, router } = await mountShell(path)
  expect(router.currentRoute.value.name).toBe('not-found')
  expect(wrapper.get('main h1').text()).toBe('找不到页面')
  wrapper.unmount()
})

test('导览与工作台共用原有主题及输入输出语义色', () => {
  const theme = readFileSync(resolve('src/app/base.css'), 'utf8')
  for (const token of ['--color-primary: #255c99', '--color-bg: #f4f6f9', '--wb-io-in-text: #0f5b4f', '--wb-io-out-text: #94400e']) {
    expect(theme).toContain(token)
  }
  expect(readFileSync(resolve('src/workspace/workbench.css'), 'utf8')).not.toContain('--wb-io-in-text:')
})
