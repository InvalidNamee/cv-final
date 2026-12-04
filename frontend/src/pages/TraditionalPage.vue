<script setup lang="ts">
const groups = [
  { title: '分类器与学习', methods: ['SVM', '决策树', 'AdaBoost', 'Latent SVM'] },
  { title: '降维与子空间', methods: ['PCA / Eigenfaces', 'LDA / Fisherfaces', 'ICA'] },
  { title: '特征汇聚', methods: ['Fisher Vector'] },
]
</script>

<template>
  <main class="page traditional">
    <h1 class="display-title">传统学习与降维</h1>
    <p class="lead muted">本页为占位说明。以下方法本期暂未实现，不提供运行控件或结果图。</p>
    <div class="groups">
      <section v-for="group in groups" :key="group.title" class="panel">
        <h2 class="section-title">{{ group.title }}</h2>
        <ul>
          <li v-for="method in group.methods" :key="method">{{ method }}</li>
        </ul>
      </section>
    </div>
    <p class="small muted">当前浏览器 OpenCV.js 未提供 SVM、PCA、LDA、ICA 等能力。后续实现需要后端算法执行和额外的机器学习依赖，不属于本轮变更。</p>
    <RouterLink to="/experiments/features">返回特征提取与表示</RouterLink>
  </main>
</template>

<style scoped>
.traditional { display: grid; gap: var(--space-4); max-width: 960px; }
.lead { max-width: 40rem; }
.groups { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
.groups section { padding: var(--space-4); }
.groups ul { margin: var(--space-2) 0 0; padding-left: 1.25rem; }
.groups li + li { margin-top: var(--space-1); }
@media (max-width: 720px) { .groups { grid-template-columns: 1fr; } }
</style>
