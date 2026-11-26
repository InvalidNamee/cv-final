<script setup lang="ts">
import Button from 'primevue/button'
import { experimentRoutes } from '../app/router'
</script>

<template>
  <main class="page about">
    <section class="intro">
      <h1 class="page-title">关于</h1>
      <p>计算机视觉课程实验项目，在本机浏览器中导入图像或短视频，对原图或选定帧运行算法。</p>
      <dl>
        <dt>技术栈</dt>
        <dd>前端 Vue 3 + TypeScript；后端 Python + FastAPI；算法 OpenCV。</dd>
        <dt>运行方式</dt>
        <dd>本机运行，处理在 CPU 上完成，无需联网。</dd>
      </dl>
      <Button as="a" href="https://github.com/InvalidNamee/cv-final" label="GitHub 仓库"
        severity="secondary" outlined size="small" />
    </section>

    <section v-for="entry in experimentRoutes" :key="entry.path" class="scope panel" :aria-labelledby="`${String(entry.name)}-scope`">
      <h2 :id="`${String(entry.name)}-scope`" class="section-title">{{ entry.meta?.title }}</h2>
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
    </section>
  </main>
</template>

<style scoped>
.about { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: var(--space-6); align-items: start; }
.intro { display: grid; gap: var(--space-4); justify-items: start; }
dl { display: grid; grid-template-columns: auto 1fr; gap: var(--space-2) var(--space-4); margin: 0; }
dt { color: var(--color-muted); }
dd { margin: 0; }
.scope { padding: var(--space-5); display: grid; gap: var(--space-3); }
.method-table { width: 100%; border-collapse: collapse; }
.method-table th, .method-table td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--color-line); text-align: left; }
.method-table thead th { color: var(--color-muted); font-size: var(--text-small); font-weight: 500; }
.method-table tbody th { font-weight: 600; white-space: nowrap; }
.method-table tr:last-child > * { border-bottom: 0; }
.method-table code { color: var(--color-muted); font-size: var(--text-small); }
@media (max-width: 900px) { .about { grid-template-columns: 1fr; } }
</style>
