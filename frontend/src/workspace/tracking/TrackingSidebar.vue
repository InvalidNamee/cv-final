<script setup lang="ts">
import { PanelLeftClose, PanelLeftOpen, Play } from 'lucide-vue-next'
import Button from 'primevue/button'

export type TrackingArchId = 'yunet' | 'haar' | 'bytetrack' | 'sort'
export type TrackingNavItem = TrackingArchId | 'demo'

const ARCH_GROUPS: readonly {
  title: string
  items: readonly { label: string; value: TrackingArchId; hint: string }[]
}[] = [
  {
    title: '人脸检测',
    items: [
      { label: 'YuNet', value: 'yunet', hint: '轻量单阶段网络 · 框与 5 点关键点' },
      { label: 'Viola-Jones Haar', value: 'haar', hint: '灰度积分图 + AdaBoost 级联分类器' },
    ],
  },
  {
    title: '目标追踪',
    items: [
      { label: 'ByteTrack', value: 'bytetrack', hint: 'Kalman 预测 + 高低分双阶段 IoU 匹配' },
      { label: 'SORT', value: 'sort', hint: 'Kalman 预测 + 高分单阶段 IoU 匹配' },
    ],
  },
]

const props = defineProps<{
  open: boolean
  inDrawer?: boolean
  activeItem: TrackingNavItem
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  'select-item': [item: TrackingNavItem]
}>()

const showContent = () => props.inDrawer || props.open
</script>

<template>
  <component
    :is="inDrawer ? 'div' : 'aside'"
    class="tracking-library"
    :class="{ panel: !inDrawer, 'is-collapsed': !inDrawer && !open, 'in-drawer': inDrawer }"
    :aria-label="inDrawer ? undefined : '追踪模块导航栏'"
  >
    <div v-if="!inDrawer" class="sidebar-rail sidebar-rail--left">
      <h2 v-if="open" class="sidebar-title">架构与演示</h2>
      <Button
        class="sidebar-toggle sidebar-toggle--library"
        :aria-label="open ? '收起模块导航栏' : '展开模块导航栏'"
        :title="open ? '收起模块导航栏' : '展开模块导航栏'"
        text
        rounded
        :aria-expanded="open"
        @click="emit('update:open', !open)"
      >
        <template #icon>
          <PanelLeftClose v-if="open" :size="18" data-sidebar-icon="left" aria-hidden="true" />
          <PanelLeftOpen v-else :size="18" data-sidebar-icon="left" aria-hidden="true" />
        </template>
      </Button>
    </div>

    <nav v-if="showContent()" class="sidebar-body" aria-label="追踪架构与演示切换">
      <div v-for="group in ARCH_GROUPS" :key="group.title" class="sidebar-group">
        <h3 class="sidebar-group-title">{{ group.title }}</h3>
        <div class="sidebar-list">
          <button
            v-for="item in group.items"
            :key="item.value"
            type="button"
            class="sidebar-item"
            :class="{ 'is-active': activeItem === item.value }"
            :aria-current="activeItem === item.value ? 'page' : undefined"
            :title="item.hint"
            @click="emit('select-item', item.value)"
          >
            <span>{{ item.label }}</span>
          </button>
        </div>
      </div>

      <div class="sidebar-divider" role="separator" />

      <div class="sidebar-group">
        <button
          type="button"
          class="sidebar-item sidebar-item--demo"
          :class="{ 'is-active': activeItem === 'demo' }"
          :aria-current="activeItem === 'demo' ? 'page' : undefined"
          title="运行内置视频、上传视频与本地摄像头实时追踪"
          @click="emit('select-item', 'demo')"
        >
          <Play :size="14" aria-hidden="true" />
          <span>实时演示</span>
        </button>
      </div>
    </nav>
  </component>
</template>

<style scoped>
.tracking-library {
  grid-area: library;
  padding: var(--space-2);
  min-width: 0;
  max-height: 78dvh;
  overflow: auto;
  position: sticky;
  top: calc(var(--nav-height) + 1rem);
  transition: opacity var(--wb-sidebar-transition, 220ms ease), padding var(--wb-sidebar-transition, 220ms ease);
}

.tracking-library.in-drawer {
  position: static;
  max-height: none;
  padding: 0;
  overflow: visible;
}

.tracking-library.is-collapsed {
  padding: var(--space-1);
  overflow: hidden;
}

.sidebar-rail {
  display: flex;
  align-items: center;
  min-height: 2rem;
  margin-bottom: var(--space-1);
}

.sidebar-rail--left {
  justify-content: space-between;
  padding-inline-start: 0.42rem;
}

.is-collapsed .sidebar-rail {
  justify-content: center;
  padding-inline-start: 0;
  margin-bottom: 0;
}

.sidebar-title {
  margin: 0;
  font-size: var(--text-small);
  font-weight: 700;
  color: var(--color-text);
  letter-spacing: 0.02em;
}

.sidebar-toggle {
  width: 32px !important;
  height: 32px !important;
  min-width: 32px;
  padding: 0 !important;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.sidebar-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.sidebar-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sidebar-group-title {
  margin: 0;
  padding: 0.2rem 0.45rem;
  font-size: 0.76rem;
  font-weight: 600;
  color: var(--color-muted);
}

.sidebar-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-left: 0.35rem;
}

.sidebar-divider {
  height: 1px;
  margin: 0.15rem 0.35rem;
  background: var(--color-line);
}

.sidebar-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0.4rem 0.58rem 0.4rem 0.75rem;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--text-small);
  text-align: left;
  cursor: pointer;
  transition: background-color 160ms ease, color 160ms ease;
}

.sidebar-item--demo {
  font-weight: 600;
}

.sidebar-item::before {
  content: '';
  position: absolute;
  inset: 18% auto 18% 0;
  width: 3px;
  border-radius: 3px;
  background: var(--color-primary);
  transform: scaleY(0);
  opacity: 0;
  transition: transform 160ms ease, opacity 160ms ease;
}

.sidebar-item:hover {
  background: color-mix(in srgb, var(--color-primary-soft) 65%, transparent);
}

.sidebar-item:hover::before,
.sidebar-item:focus-visible::before {
  transform: scaleY(0.65);
  opacity: 0.55;
}

.sidebar-item.is-active {
  background: var(--color-primary-soft);
  color: var(--color-primary-hover);
  font-weight: 600;
}

.sidebar-item.is-active::before {
  transform: scaleY(1);
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .tracking-library,
  .sidebar-item,
  .sidebar-item::before {
    transition: none;
  }
}

:global(html[data-reduced-motion]) .tracking-library,
:global(html[data-reduced-motion]) .sidebar-item,
:global(html[data-reduced-motion]) .sidebar-item::before {
  transition: none;
}
</style>
