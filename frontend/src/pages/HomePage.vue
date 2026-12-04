<script setup lang="ts">
import Button from 'primevue/button'
import { experimentRoutes } from '../app/router'

const steps = [
  { title: '选择素材', detail: '本地图像、MP4 短视频或内置样例；视频可暂停后选取画面。' },
  { title: '选择实验并调整参数', detail: '进入经典实验、基础图像处理或特征提取与表示工作台，按步骤调整参数。' },
  { title: '对照结果', detail: '并排查看输入和结果，点选步骤查看实际产物和原理。' },
]
</script>

<template>
  <main class="page home">
    <section class="hero">
      <div class="intro">
        <h1 class="display-title">计算机视觉实验平台</h1>
        <p class="lead muted">导入图像或短视频，在经典实验、基础图像处理或特征提取与表示工作台中运行算法并查看实际产物。</p>
        <div class="actions">
          <Button v-if="experimentRoutes[0]" as="RouterLink" :to="experimentRoutes[0].path"
            :label="`进入${String(experimentRoutes[0].meta?.title)}`" />
          <Button as="RouterLink" to="/about" label="关于项目" severity="secondary" outlined />
        </div>
      </div>
    </section>

    <section class="steps" aria-labelledby="steps-title">
      <h2 id="steps-title" class="section-title">使用步骤</h2>
      <ol>
        <li v-for="(step, index) in steps" :key="step.title" class="panel">
          <span class="step-no numeric">{{ index + 1 }}</span>
          <div>
            <h3>{{ step.title }}</h3>
            <p class="muted small">{{ step.detail }}</p>
          </div>
        </li>
      </ol>
    </section>

    <section class="experiments" aria-labelledby="experiments-title">
      <h2 id="experiments-title" class="section-title">可用实验</h2>
      <article v-for="entry in experimentRoutes" :key="entry.path" class="experiment panel">
        <header>
          <div>
            <h3 class="page-title">{{ entry.meta?.title }}</h3>
            <p class="muted">{{ entry.meta?.experiment?.summary }}</p>
          </div>
          <Button as="RouterLink" :to="entry.path" label="打开" severity="secondary" outlined size="small" />
        </header>
        <ul class="methods">
          <li v-for="method in entry.meta?.experiment?.methods" :key="method.name">
            <span class="method-name">{{ method.name }}</span>
            <code class="numeric">{{ method.call }}</code>
          </li>
        </ul>
      </article>
    </section>
  </main>
</template>

<style scoped>
.home { display: grid; gap: var(--space-6); }
.intro { display: grid; gap: var(--space-4); }
.lead { font-size: 1.0625rem; max-width: 36rem; }
.actions { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-2); }

.steps, .experiments { display: grid; gap: var(--space-4); }
.steps ol { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); margin: 0; padding: 0; list-style: none; }
.steps li { display: flex; gap: var(--space-3); padding: var(--space-4); }
.steps h3 { font-size: var(--text-body); font-weight: 650; margin-bottom: var(--space-1); }
.step-no {
  display: grid; place-items: center; flex: none;
  width: 1.75rem; height: 1.75rem; border-radius: 50%;
  background: var(--color-primary-soft); color: var(--color-primary-hover); font-weight: 650;
}

.experiment { padding: var(--space-5); display: grid; gap: var(--space-4); }
.experiment header { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); }
.experiment header p { margin-top: var(--space-1); }
.experiment header .p-button { flex: none; }
.methods { display: flex; flex-wrap: wrap; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
.methods li {
  display: grid; gap: var(--space-1); padding: var(--space-3);
  border-radius: var(--radius-sm); background: var(--color-stage);
}
.method-name { font-weight: 600; }
.methods code { color: var(--color-muted); font-size: var(--text-small); overflow-wrap: anywhere; }

@media (max-width: 900px) {
  .steps ol { grid-template-columns: 1fr; }
}
</style>
