<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import Card from 'primevue/card'
import 'primeicons/primeicons.css'
import { experimentRoutes } from '../app/router'
import { repositoryName, repositoryUrl } from '../app/project'

const sections = [
  { id: 'overview', title: '项目概览' },
  { id: 'workflow', title: '运行原理' },
  { id: 'experiments', title: '现有实验' },
  { id: 'source', title: '源代码' },
]

const documentBody = ref<HTMLElement>()
const activeSection = ref('overview')
const contentsList = ref<HTMLElement>()
const hoveredSection = ref<string>()
const lineTarget = computed(() => hoveredSection.value ?? activeSection.value)
const lineStyle = ref<{ height: string; transform: string }>()
let contentsObserver: ResizeObserver | undefined

function placeLine() {
  const list = contentsList.value
  const target = list?.querySelector(`a[href="#${lineTarget.value}"]`)
  if (!list || !target) return
  const { top, height } = target.getBoundingClientRect()
  const offset = top - list.getBoundingClientRect().top
  lineStyle.value = { height: `${height}px`, transform: `translateY(${offset}px)` }
}

function previewSection(event: PointerEvent, id: string) {
  hoveredSection.value = event.pointerType === 'mouse' ? id : undefined
}

watch(lineTarget, placeLine, { flush: 'post' })

function updateFromAnchor() {
  const id = window.location.hash.slice(1)
  if (sections.some(section => section.id === id)) activeSection.value = id
  else updateFromScroll()
}

function updateFromScroll() {
  const headings = documentBody.value?.querySelectorAll<HTMLElement>('section[id]')
  if (!headings?.length) return
  if (window.scrollY === 0) {
    activeSection.value = headings[0].id
    return
  }
  const top = document.querySelector('.site-header')?.getBoundingClientRect().bottom ?? 0
  const margin = parseFloat(getComputedStyle(headings[0]).scrollMarginTop) || 0
  const readingLine = Math.max(top, margin) + 2
  const root = document.documentElement
  if (window.scrollY + window.innerHeight >= root.scrollHeight - 2) {
    activeSection.value = headings[headings.length - 1].id
    return
  }
  activeSection.value = Array.from(headings).reverse().find(section =>
    section.getBoundingClientRect().top <= readingLine)?.id ?? headings[0].id
}

onMounted(() => {
  updateFromAnchor()
  if (window.location.hash) documentBody.value?.querySelector<HTMLElement>('#' + activeSection.value)?.scrollIntoView?.()
  placeLine()
  if (typeof ResizeObserver !== 'undefined' && contentsList.value) {
    contentsObserver = new ResizeObserver(placeLine)
    contentsObserver.observe(contentsList.value)
    for (const link of contentsList.value.querySelectorAll('a')) contentsObserver.observe(link)
  }
  window.addEventListener('hashchange', updateFromAnchor)
  window.addEventListener('scroll', updateFromScroll, { passive: true })
  window.addEventListener('resize', updateFromScroll)
})

onUnmounted(() => {
  contentsObserver?.disconnect()
  window.removeEventListener('hashchange', updateFromAnchor)
  window.removeEventListener('scroll', updateFromScroll)
  window.removeEventListener('resize', updateFromScroll)
})
</script>

<template>
  <main class="page about">
    <h1 class="display-title">关于项目</h1>
    <nav class="contents" aria-label="本页目录">
      <h2 class="section-title">本页目录</h2>
      <div ref="contentsList" class="contents-list" @pointerleave="hoveredSection = undefined">
        <ol>
          <li v-for="section in sections" :key="section.id">
            <a :href="`#${section.id}`" :aria-current="activeSection === section.id ? 'location' : undefined"
              @pointerenter="previewSection($event, section.id)"
              @click="activeSection = section.id">{{ section.title }}</a>
          </li>
        </ol>
        <span v-if="lineStyle" class="contents-line" aria-hidden="true" :style="lineStyle" />
      </div>
    </nav>
    <article ref="documentBody" class="document">
      <section id="overview">
        <h2>项目概览</h2>
        <p>这是《计算机视觉》课程的交互式实验平台。你可以用同一张图像比较不同方法，也可以沿着流程图逐步查看算法如何把输入变成结果。</p>
        <p>从<a href="#experiments">现有实验</a>查找方法，点击分区标题进入工作台。首页的插图用于说明任务区别，工作台显示所选素材的实际计算结果。</p>
      </section>
      <section id="workflow">
        <h2>运行原理</h2>
        <ol class="workflow">
          <li><strong>准备素材。</strong> 选择内置样例、上传本地图像，或暂停视频并选取一帧。双图匹配需要两张图像。</li>
          <li><strong>选择方法。</strong> 在左侧切换算法，点选流程图中的操作，在参数区调整对应设置。</li>
          <li><strong>查看结果。</strong> 选择「单步运行」观察中间产物，或用「运行全部」得到最终结果。点选步骤可查阅原理、代码和可视化。</li>
        </ol>
        <p class="runtime">基础图像处理和单图特征实验由浏览器使用 OpenCV.js 计算。双图匹配与拼接、图像分类、图像分割和目标检测由本地后端执行。深度模型需要提前准备权重，实际使用的设备与耗时可在结果中查看。</p>
      </section>
      <section id="experiments">
        <h2>现有实验</h2>
        <div v-for="entry in experimentRoutes" :key="entry.path" class="scope">
          <h3 class="section-title"><RouterLink :to="entry.path">{{ entry.meta?.title }} <i class="pi pi-arrow-up-right" aria-hidden="true" /></RouterLink></h3>
          <table class="method-table" :aria-label="entry.meta?.title">
            <thead><tr><th scope="col">方法</th><th scope="col">用途</th><th scope="col">关键调用</th></tr></thead>
            <tbody>
              <tr v-for="method in entry.meta?.experiment?.methods" :key="method.name">
                <th scope="row">{{ method.name }}</th>
                <td>{{ method.purpose }}</td>
                <td><code class="numeric">{{ method.call }}</code></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small muted limits">
          本期未接入 denseSIFT、SURF、Haar-like 和 Fisher Vector；独立的传统学习与降维实验（PCA/LDA/ICA 等）本期未实现。
          <RouterLink to="/experiments/traditional">查看占位说明</RouterLink>。
        </p>
      </section>
      <section id="source">
        <h2>源代码</h2>
        <Card>
          <template #title>
            <div class="repository"><i class="pi pi-github" aria-hidden="true" /> <span>{{ repositoryName }}</span></div>
          </template>
          <template #content><p>仓库包含前后端源码、环境配置、模型准备说明和测试。</p></template>
          <template #footer>
            <Button as="a" :href="repositoryUrl" label="查看仓库" icon="pi pi-external-link"
              icon-pos="right" severity="secondary" outlined size="small" />
          </template>
        </Card>
      </section>
    </article>
  </main>
</template>

<style scoped>
.about {
  max-width: 1152px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 11rem;
  gap: var(--space-5) clamp(1.5rem, 5vw, 4rem);
  align-items: start;
}
.about > h1 { grid-column: 1 / -1; }
.contents {
  grid-column: 2;
  grid-row: 2;
  position: sticky;
  top: calc(var(--nav-height) + var(--space-5));
}
.contents-list {
  position: relative;
  margin: var(--space-3) 0 0;
}
.contents ol {
  margin: 0;
  padding: 0;
  border-left: 1px solid var(--color-line);
  list-style: none;
}
.contents li + li { margin-top: var(--space-2); }
.contents a {
  display: block;
  position: relative;
  padding: var(--space-1) var(--space-3);
  color: var(--color-muted);
  text-decoration: none;
}
.contents-line {
  position: absolute;
  inset: 0 auto auto 0;
  width: 2px;
  border-radius: 1px;
  background: var(--color-primary);
  pointer-events: none;
  transition: transform 320ms cubic-bezier(.2,.75,.3,1), height 320ms ease;
}
.contents a:hover, .contents a[aria-current="location"] { color: var(--color-text); }
.contents a:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.document {
  grid-column: 1;
  grid-row: 2;
  min-width: 0;
  background: var(--color-panel);
  padding: clamp(1rem, 4vw, 2.5rem);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
.document section { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); scroll-margin-top: calc(var(--nav-height) + var(--space-4)); }
.document section + section { margin-top: var(--space-6); padding-top: var(--space-5); border-top: 1px solid var(--color-line); }
.document h2 { font: 600 var(--text-title)/1.3 var(--font-serif); }
.document p, .workflow { line-height: 1.85; max-width: 72ch; }
.workflow { margin: 0; padding-left: 1.5rem; }
.workflow li + li { margin-top: .65rem; }
.workflow li::marker { color: var(--color-primary); font-weight: 650; }
.runtime { background: var(--color-primary-soft); border-left: 3px solid var(--color-primary); padding: .8rem 1rem; font-size: .9rem; }
.document a:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; }
.scope h3 a { text-decoration: none; display: inline-flex; align-items: center; gap: .5rem; }
.scope h3 a:hover { text-decoration: underline; text-underline-offset: .2em; }
.scope h3 i { font-size: .8em; }
.scope + .scope { margin-top: 1.2rem; }
.limits { margin-top: 1rem; }
#source :deep(.p-card) { background: var(--color-bg); border: 1px solid var(--color-line); box-shadow: none; }
.scope { display: grid; grid-template-columns: minmax(0,1fr); gap: var(--space-2); }
.method-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: .89rem; overflow-wrap: anywhere; }
.method-table th:first-child { width: 25%; }
.method-table th:last-child { width: 36%; }
.method-table thead { background: var(--color-stage); }
.method-table tbody th { font-weight: 550; }
.method-table tbody tr:hover { background: var(--color-bg); }
.method-table code { color: var(--color-primary-hover); }
.method-table th, .method-table td { padding: var(--space-2); border-bottom: 1px solid var(--color-line); text-align: left; }
.method-table thead th { color: var(--color-muted); font-size: var(--text-small); }
.method-table code { overflow-wrap: anywhere; font-size: var(--text-small); }
.repository { display: flex; align-items: center; gap: var(--space-2); overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .about { grid-template-columns: minmax(0,1fr); padding-inline: var(--space-3); }
  .contents, .document { grid-column: 1; grid-row: auto; position: static; }
  .method-table th, .method-table td { padding-inline: var(--space-1); }
}
@media (max-width: 540px) {
  .method-table, .method-table tbody { display: block; }
  .method-table thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
  .method-table tr { display: grid; padding: .8rem 0; border-bottom: 1px solid var(--color-line); gap: .2rem; }
  .method-table tbody th:first-child, .method-table td { padding: 0; width: auto; border: none; }
  .method-table tbody th { font-weight: 650; }
  .method-table td { color: var(--color-muted); }
}
</style>
