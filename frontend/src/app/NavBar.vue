<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Menubar from 'primevue/menubar'
import BackendStatus from './BackendStatus.vue'
import MotionPreference from './MotionPreference.vue'
import { routes } from './router'

const current = useRoute()
const activeRoute = computed(() => String(current.meta?.section ?? current.name ?? ''))
const items = routes.filter(route => route.meta?.title)
  .map(route => ({ label: String(route.meta?.title), route: route.name }))
const bar = ref<HTMLElement>()
const hovered = ref<string>()
const lineStyle = ref({ width: '0px', transform: 'translateX(0px)' })
let observer: ResizeObserver | undefined

function placeLine() {
  const bounds = bar.value?.getBoundingClientRect()
  const links = bar.value?.querySelectorAll<HTMLElement>('.nav-link')
  const target = Array.from(links ?? []).find(link =>
    link.dataset.route === (hovered.value ?? activeRoute.value))
  const rect = target?.getBoundingClientRect()
  const width = rect && bounds ? Math.max(0, rect.width - 24) : 0
  const offset = width && bounds && rect ? rect.left - bounds.left + 12 : 0
  lineStyle.value = { width: `${width}px`, transform: `translateX(${offset}px)` }
}

function preview(event: PointerEvent, route: string) {
  if (event.pointerType === 'mouse') hovered.value = route
}

function clearPreview() {
  hovered.value = undefined
}

watch(activeRoute, () => { hovered.value = undefined; placeLine() }, { flush: 'post' })
watch(hovered, placeLine, { flush: 'post' })
onMounted(() => {
  placeLine()
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(placeLine)
  if (bar.value) observer.observe(bar.value)
  bar.value?.querySelectorAll('.nav-link').forEach(link => observer?.observe(link))
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <header ref="bar" class="site-header">
  <Menubar breakpoint="1240px" :model="items" aria-label="主导航" class="navbar"
    :pt="{ rootList: { onPointerleave: clearPreview } }"
    :dt="{ borderRadius: '0', padding: '0 1.5rem', gap: '1.5rem', item: { focusBackground: 'transparent', activeBackground: 'transparent' } }">
    <template #start>
      <RouterLink class="brand" to="/">
        <img :src="'/viewfinder.svg'" alt="" width="22" height="22" />
        <span>计算机视觉实验平台</span>
      </RouterLink>
    </template>
    <template #item="{ item, props }">
      <RouterLink v-bind="props.action" :to="{ name: item.route }" class="nav-link"
        :data-route="item.route" :data-preview="hovered === item.route || undefined"
        :aria-current="activeRoute === item.route ? 'page' : undefined"
        @pointerenter="preview($event, item.route)">
        <span class="nav-label">{{ item.label }}</span>
      </RouterLink>
    </template>
    <template #end><div class="nav-settings"><MotionPreference /><BackendStatus /></div></template>
  </Menubar>
  <span class="nav-line" aria-hidden="true" :style="lineStyle" />
  </header>
</template>

<style scoped>
.site-header {
  position: sticky;
  top: 0;
  z-index: 10;
}
.navbar {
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
  white-space: nowrap;
  color: var(--color-muted);
  text-decoration: none;
}
.nav-link:focus-visible, .navbar :deep([role="menubar"]:focus-visible [data-p-focused="true"] .nav-link) {
  outline: 2px solid var(--color-primary);
  outline-offset: -2px;
}
.nav-settings { display: flex; align-items: center; gap: var(--space-3); }
.nav-link[aria-current="page"] { color: var(--color-primary); font-weight: 600; }
.nav-line {
  position: absolute;
  inset: auto auto 1px 0;
  height: 2px;
  border-radius: 1px;
  background: var(--color-primary);
  pointer-events: none;
  transition: transform 320ms cubic-bezier(.2,.75,.3,1), width 320ms ease;
}
.nav-link[data-preview] { color: var(--color-primary-hover); }
@supports (background-clip: text) {
  @media (prefers-reduced-motion: no-preference) and (hover: hover) {
    :global(html:not([data-reduced-motion]) .site-header .nav-link[data-preview] .nav-label) {
      background: linear-gradient(115deg, var(--color-primary-hover) 35%, #75b9f4 49%, var(--color-primary-hover) 63%) 100% 50% / 230% 100%;
      background-clip: text;
      color: transparent;
      animation: nav-reflection 320ms ease-out both;
    }
  }
}
@keyframes nav-reflection {
  to { background-position: 22% 50%; }
}
@media (min-width: 1241px) and (max-width: 1360px) {
  .navbar { gap: .75rem; padding-inline: 1rem; }
  .navbar .nav-link { padding-inline: .6rem; }
}
@media (max-width: 1240px) {
  .nav-line { display: none; }
  .navbar :deep(.p-menubar-root-list) {
    padding: .5rem 1rem;
    border: 1px solid var(--color-line);
    box-shadow: var(--shadow-md);
    background: var(--color-panel);
    max-height: calc(100dvh - var(--nav-height));
    overflow: auto;
  }
  .navbar .nav-link { min-height: 44px; padding: .5rem .75rem; }
  .nav-label { position: relative; }
  .nav-label::after {
    content: '';
    position: absolute;
    inset: auto 0 -.32rem;
    height: 2px;
    border-radius: 1px;
    background: var(--color-primary);
    transform: scaleX(0);
    transform-origin: left;
    transition: transform 220ms ease;
  }
  .nav-link[aria-current="page"] .nav-label::after,
  .nav-link[data-preview] .nav-label::after { transform: scaleX(1); }
}
@media (max-width: 720px) {
  .navbar { padding-inline: var(--space-2); gap: var(--space-2); }
  .brand { font-size: .875rem; gap: var(--space-1); }
  .brand img { flex: none; width: 18px; height: 18px; }
  .nav-settings { gap: var(--space-1); }
}
</style>
