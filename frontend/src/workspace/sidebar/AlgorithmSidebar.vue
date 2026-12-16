<script setup lang="ts">
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import Button from 'primevue/button'
import AlgorithmTree from './AlgorithmTree.vue'
import type { TreeNode } from 'primevue/treenode'

defineProps<{
  open: boolean
  tree: TreeNode[]
  expandedKeys: Record<string, boolean>
  selectionKeys: Record<string, boolean>
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  'update:expandedKeys': [keys: Record<string, boolean>]
  select: [node: TreeNode]
}>()
</script>

<template>
  <aside class="panel work-library" :class="{ 'is-collapsed': !open }" aria-label="算法栏">
    <div class="sidebar-rail sidebar-rail--left">
      <h2 v-if="open" class="sidebar-title">算法</h2>
      <Button
        class="sidebar-toggle sidebar-toggle--library"
        :aria-label="open ? '收起算法栏' : '展开算法栏'"
        :title="open ? '收起算法栏' : '展开算法栏'"
        text
        rounded
        :aria-expanded="open"
        @click="emit('update:open', !open)">
        <template #icon>
          <PanelLeftClose v-if="open" :size="18" data-sidebar-icon="left" aria-hidden="true" />
          <PanelLeftOpen v-else :size="18" data-sidebar-icon="left" aria-hidden="true" />
        </template>
      </Button>
    </div>
    <div v-if="open" class="sidebar-body">
      <AlgorithmTree :expanded-keys="expandedKeys" :selection-keys="selectionKeys" :tree="tree"
        @update:expanded-keys="emit('update:expandedKeys', $event)" @select="emit('select', $event)" />
    </div>
  </aside>
</template>

<style scoped>
.work-library {
  grid-area: library;
  padding: var(--space-2);
  min-width: 0;
  max-height: 78dvh;
  overflow: auto;
  position: sticky;
  top: calc(var(--nav-height) + 1rem);
  transition: opacity var(--wb-sidebar-transition, 220ms ease), padding var(--wb-sidebar-transition, 220ms ease);
}
.work-library.is-collapsed {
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
.sidebar-body { min-width: 0; }
</style>
