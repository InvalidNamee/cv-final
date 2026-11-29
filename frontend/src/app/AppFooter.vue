<script setup lang="ts">
import { repositoryUrl } from './project'
</script>

<template>
  <footer class="site-footer">
    <span>计算机视觉实验平台 · 《计算机视觉》课程项目</span>
    <nav aria-label="页脚导航">
      <RouterLink class="footer-link" to="/about">关于</RouterLink>
      <a class="footer-link" :href="repositoryUrl">GitHub</a>
    </nav>
  </footer>
</template>

<style scoped>
.site-footer, nav { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
.site-footer {
  justify-content: space-between;
  border-top: 1px solid var(--color-line);
  align-items: center;
  padding: var(--space-5) var(--space-5);
  color: var(--color-muted);
  font-size: var(--text-small);
}
nav { align-items: center; }
.footer-link {
  color: var(--color-text);
  text-decoration: none;
  transition: color 160ms ease;
}
.footer-link:hover, .footer-link:focus-visible { color: var(--color-primary-hover); }
.footer-link:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
}
</style>
