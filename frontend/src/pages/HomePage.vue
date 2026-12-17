<script setup lang="ts">
import Button from 'primevue/button'
import { ArrowRight } from 'lucide-vue-next'
import { experimentRoutes } from '../app/router'
import ExperimentCard from './home/ExperimentCard.vue'
import VisionScene from './home/VisionScene.vue'

const steps = ['选择素材', '选择实验并调整参数', '对照结果']
</script>

<template>
  <main class="page home">
    <section class="hero">
      <div class="intro">
        <h1 class="display-title">计算机视觉实验平台</h1>
        <p class="lead muted">从一张图像或一帧视频开始，逐步运行算法，<br class="wide" />对照每一步的图像、代码与数学原理。</p>
        <div class="actions">
          <Button v-if="experimentRoutes[0]" as="RouterLink" :to="experimentRoutes[0].path">
            进入{{ experimentRoutes[0].meta?.title }} <ArrowRight :size="17" />
          </Button>
          <Button as="RouterLink" to="/about" label="关于项目" severity="secondary" outlined />
        </div>
      </div>
      <figure>
        <VisionScene mode="hero" />
        <figcaption><span>输入 · 原图</span>窗边的猫 · 处理示意<span>输出 · 边缘</span></figcaption>
      </figure>
    </section>
    <ol class="steps" aria-label="使用步骤">
      <li v-for="(step, index) in steps" :key="step">
        <span>{{ index + 1 }}</span><h3>{{ step }}</h3>
      </li>
    </ol>
    <section aria-labelledby="experiments-title">
      <h2 id="experiments-title" class="page-title">可用实验</h2>
      <div class="experiments">
        <ExperimentCard v-for="entry in experimentRoutes" :key="entry.path" :entry="entry" />
      </div>
    </section>
  </main>
</template>

<style scoped>
.home { max-width: 1280px; display: grid; gap: 2rem; }
.hero { display: grid; grid-template-columns: 1fr 1.1fr; gap: 4%; align-items: center; }
.intro { display: grid; gap: 1.25rem; }
.lead { font-size: 1.08rem; line-height: 1.9; }
.actions { display: flex; flex-wrap: wrap; gap: .8rem; margin-top: .35rem; }
figure svg { border-radius: var(--radius-md); }
figcaption { margin-top: .6rem; display: flex; align-items: center; justify-content: space-between; font-size: var(--text-small); color: var(--color-muted); }
figcaption span { border-radius: 6px; padding: .12rem .55rem; color: var(--wb-io-in-text); background: var(--wb-io-in-bg); }
figcaption span:last-child { color: var(--wb-io-out-text); background: var(--wb-io-out-bg); }
.steps { list-style: none; margin: 0; padding: .9rem 0; display: flex; align-items: center; border-block: 1px solid var(--color-line); }
.steps li { display: flex; align-items: center; gap: .65rem; }
.steps li:not(:last-child) { flex: 1; }
.steps li:not(:last-child)::after { content: ''; height: 1px; background: var(--color-line); margin: 0 2vw; flex: 1; }
.steps span { background: var(--color-primary-soft); color: var(--color-primary-hover); font-weight: 650; border-radius: 50%; width: 1.7rem; text-align: center; line-height: 1.7rem; }
.steps h3 { font-size: .94rem; font-weight: 550; }
.experiments { display: grid; gap: 1rem; grid-template-columns: repeat(3,minmax(0,1fr)); margin-top: 1rem; }
@media (max-width: 1120px) { .experiments { grid-template-columns: repeat(3,minmax(0,1fr)); } }
@media (max-width: 850px) {
  .experiments { grid-template-columns: repeat(2,minmax(0,1fr)); }
  .hero { grid-template-columns: 1fr; gap: 1.6rem; }
  .wide { display: none; }
  .home { max-width: 690px; }
}
@media (max-width: 600px) {
  .home { padding: 1.6rem 1rem; gap: 1.4rem; }
  h1 { font-size: min(9vw, 2.25rem); }
  .intro { gap: .85rem; }
  .lead { font-size: 1rem; }
  .steps { align-items: start; flex-direction: column; gap: .5rem; }
  .steps li::after { display: none; }
  .experiments { grid-template-columns: 1fr; }
  figcaption { font-size: .74rem; }
}
</style>
