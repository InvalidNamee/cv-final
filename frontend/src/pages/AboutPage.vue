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
    <h1 class="display-title">关于</h1>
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
        <p>《计算机视觉》课程实验项目。当前可在经典实验、基础图像处理、特征提取与表示三个工作台中运行算法，并逐步查看实际产物与原理。</p>
      </section>
      <section id="workflow">
        <h2>运行原理</h2>
        <ol class="workflow">
          <li>选择图像或暂停的视频帧</li>
          <li>选择实验并调整当前方法适用的参数</li>
          <li>在浏览器内运行，查看实际产物和逐步说明</li>
        </ol>
        <p class="muted">各实验由浏览器使用 OpenCV.js 在本机 CPU 上计算。</p>
      </section>
      <section id="experiments">
        <h2>现有实验</h2>
        <div v-for="entry in experimentRoutes" :key="entry.path" class="scope">
          <h3 class="section-title">{{ entry.meta?.title }}</h3>
          <table class="method-table">
            <thead><tr><th scope="col">方法</th><th scope="col">用途</th><th scope="col">OpenCV 调用</th></tr></thead>
            <tbody>
              <tr v-for="method in entry.meta?.experiment?.methods" :key="method.name">
                <th scope="row">{{ method.name }}</th>
                <td>{{ method.purpose }}</td>
                <td><code class="numeric">{{ method.call }}</code></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small muted">
          本期未接入 LBP、HOG、SIFT、denseSIFT、SURF、Haar-like 和 Fisher Vector；传统学习与降维（SVM、PCA/LDA/ICA 等）本期未实现：
          <RouterLink to="/experiments/traditional">查看占位说明</RouterLink>。
        </p>
      </section>
      <section id="source">
        <h2>源代码</h2>
        <Card>
          <template #title>
            <div class="repository"><i class="pi pi-github" aria-hidden="true" /> <span>{{ repositoryName }}</span></div>
          </template>
          <template #content><p>项目源码、启动说明和测试。</p></template>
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
  max-width: 1080px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 11rem;
  gap: var(--space-5) var(--space-6);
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
.document section { display: grid; gap: var(--space-3); scroll-margin-top: calc(var(--nav-height) + var(--space-4)); }
.document section + section { margin-top: var(--space-6); padding-top: var(--space-5); border-top: 1px solid var(--color-line); }
.document h2 { font: 600 var(--text-title)/1.3 var(--font-serif); }
.workflow { margin: 0; padding-left: 1.25rem; }
.scope { display: grid; gap: var(--space-2); }
.method-table { width: 100%; border-collapse: collapse; }
.method-table th, .method-table td { padding: var(--space-2); border-bottom: 1px solid var(--color-line); text-align: left; }
.method-table thead th { color: var(--color-muted); font-size: var(--text-small); }
.method-table code { overflow-wrap: anywhere; font-size: var(--text-small); }
.repository { display: flex; align-items: center; gap: var(--space-2); overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .about { grid-template-columns: 1fr; padding-inline: var(--space-3); }
  .contents, .document { grid-column: 1; grid-row: auto; position: static; }
  .method-table th, .method-table td { padding-inline: var(--space-1); }
}
</style>
