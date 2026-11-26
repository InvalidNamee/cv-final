<script setup lang="ts">
import { useRoute } from 'vue-router'
import Menubar from 'primevue/menubar'
import BackendStatus from './BackendStatus.vue'
import { routes } from './router'

const current = useRoute()
const items = routes.filter(route => route.meta?.title)
  .map(route => ({ label: String(route.meta?.title), route: route.name }))
</script>

<template>
  <Menubar :model="items" aria-label="主导航" class="navbar"
    :dt="{ borderRadius: '0', padding: '0 1.5rem', gap: '1.5rem', item: { focusBackground: 'transparent', activeBackground: 'transparent' } }">
    <template #start>
      <RouterLink class="brand" to="/">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#a34c33" />
          <rect x="6" y="6" width="5" height="5" fill="#fffdf8" />
          <rect x="13" y="6" width="5" height="5" fill="#fffdf8" opacity=".55" />
          <rect x="6" y="13" width="5" height="5" fill="#fffdf8" opacity=".55" />
          <rect x="13" y="13" width="5" height="5" fill="#fffdf8" />
        </svg>
        <span>计算机视觉实验平台</span>
      </RouterLink>
    </template>
    <template #item="{ item, props }">
      <RouterLink v-bind="props.action" :to="{ name: item.route }" class="nav-link"
        :aria-current="current.name === item.route ? 'page' : undefined">{{ item.label }}</RouterLink>
    </template>
    <template #end><BackendStatus /></template>
  </Menubar>
</template>

<style scoped>
.navbar {
  position: sticky;
  top: 0;
  z-index: 10;
  min-height: var(--nav-height);
  border-width: 0 0 1px;
}
.brand {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text);
  font: 600 1.0625rem var(--font-serif);
  text-decoration: none;
}
.nav-link {
  position: relative;
  color: var(--color-muted);
  text-decoration: none;
}
.nav-link:hover { color: var(--color-text); }
.nav-link[aria-current="page"] { color: var(--color-text); font-weight: 600; }
.nav-link[aria-current="page"]::after {
  content: "";
  position: absolute;
  inset: auto .75rem 0;
  height: 2px;
  border-radius: 1px;
  background: var(--color-primary);
}
</style>
