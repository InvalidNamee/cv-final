<script setup lang="ts">
import Button from 'primevue/button'
</script>

<template>
  <main class="page not-found">
    <p class="code" aria-hidden="true">404</p>
    <h1 class="page-title">找不到页面</h1>
    <p class="muted">地址不存在。</p>
    <Button as="RouterLink" to="/" label="返回首页" />
  </main>
</template>

<style scoped>
.not-found { display: grid; justify-items: center; gap: var(--space-3); text-align: center; padding-top: 18vh; }
.code { font: 600 4.5rem/1 var(--font-serif); color: var(--color-line); }
</style>
