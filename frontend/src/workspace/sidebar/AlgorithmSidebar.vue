<script setup lang="ts">
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import Button from 'primevue/button'
import Tree from 'primevue/tree'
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
      <Tree :expanded-keys="expandedKeys" :selection-keys="selectionKeys" :value="tree" selection-mode="single"
        @update:expanded-keys="emit('update:expandedKeys', $event)" @node-select="emit('select', $event)">
        <template #nodetoggleicon="{ expanded }">
          <ChevronRight :size="14" class="tree-chevron" :class="{ 'is-expanded': expanded }" data-tree-chevron aria-hidden="true" />
        </template>
        <template #default="{ node }">
          <span class="tree-node-row">
            <span class="tree-node-text">{{ node.label }}</span>
            <span v-if="node.data && node.data.compatible === false" class="compat-tag">需换素材</span>
          </span>
        </template>
      </Tree>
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
.work-library :deep(.p-tree) { padding: 0; font-size: var(--text-small); }
.work-library :deep(.p-tree-root-children),
.work-library :deep(.p-tree-node-children) { padding-left: 0.65rem; }
.work-library :deep(.p-tree-node-content) {
  display: flex;
  align-items: center;
  padding: 0.3rem 0.48rem;
  border-radius: var(--radius-sm);
  gap: 0.25rem;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.work-library :deep(.p-tree-node-content:hover) {
  background: color-mix(in srgb, var(--wb-active-soft) 65%, transparent);
}
.work-library :deep(.p-tree-node-label) { order: 1; flex: 1 1 auto; min-width: 0; }
.work-library :deep(.p-tree-node-toggle-button) {
  order: 2;
  margin-inline-start: auto;
  width: 1.4rem;
  height: 1.4rem;
  padding: 0;
  flex-shrink: 0;
  color: var(--color-muted);
}
.work-library :deep(.p-tree-node-leaf > .p-tree-node-content .p-tree-node-toggle-button) { display: none; }
.work-library :deep(.p-tree-node:not(.p-tree-node-leaf) > .p-tree-node-content) {
  font-weight: 600;
  color: var(--color-muted);
}
.work-library :deep(.p-tree-node:not(.p-tree-node-leaf) > .p-tree-node-content:hover) {
  background: color-mix(in srgb, var(--wb-active-soft) 55%, transparent);
  color: var(--color-text);
}
.work-library :deep(.p-tree-node[aria-selected="true"] > .p-tree-node-content),
.work-library :deep(.p-tree-node-content.p-tree-node-selected) {
  background: var(--wb-active-soft);
  color: var(--color-primary-hover);
  font-weight: 600;
  box-shadow: inset 3px 0 0 var(--wb-active-border);
}
.tree-chevron {
  transition: transform 160ms ease;
}
.tree-chevron.is-expanded {
  transform: rotate(90deg);
}
.tree-node-row {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
  min-width: 0;
}
.tree-node-text {
  min-width: 0;
}
.compat-tag {
  display: inline-flex;
  align-items: center;
  padding: 0.04rem 0.34rem;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 500;
  line-height: 1.3;
  color: var(--color-muted);
  background: color-mix(in srgb, var(--color-line) 55%, transparent);
  border: 1px solid var(--color-line);
}
@media (prefers-reduced-motion: reduce) {
  .tree-chevron { transition: none; }
}
</style>
