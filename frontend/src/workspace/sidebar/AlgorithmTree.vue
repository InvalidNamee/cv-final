<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'
import Tree from 'primevue/tree'
import type { TreeNode } from 'primevue/treenode'

defineProps<{
  tree: TreeNode[]
  expandedKeys: Record<string, boolean>
  selectionKeys: Record<string, boolean>
}>()

const emit = defineEmits<{
  'update:expandedKeys': [keys: Record<string, boolean>]
  select: [node: TreeNode]
}>()
</script>

<template>
  <Tree class="algorithm-tree" :expanded-keys="expandedKeys" :selection-keys="selectionKeys" :value="tree" selection-mode="single"
    @update:expanded-keys="emit('update:expandedKeys', $event)" @node-select="emit('select', $event)">
    <template #nodetoggleicon="{ expanded }">
      <ChevronRight :size="14" class="tree-chevron" :class="{ 'is-expanded': expanded }" data-tree-chevron aria-hidden="true" />
    </template>
    <template #default="{ node }">
      <span class="tree-node-row">
        <span class="tree-node-text">{{ node.label }}</span>
        <span v-if="node.data?.statusBadge" class="compat-tag">{{ node.data.statusBadge }}</span>
      </span>
    </template>
  </Tree>
</template>

<style scoped>
.algorithm-tree.p-tree { padding: 0; font-size: var(--text-small); }
.algorithm-tree :deep(.p-tree-root-children),
.algorithm-tree :deep(.p-tree-node-children) { padding-left: 0.65rem; }
.algorithm-tree :deep(.p-tree-node-content) {
  display: flex;
  align-items: center;
  padding: 0.3rem 0.48rem;
  border-radius: var(--radius-sm);
  gap: 0.25rem;
  cursor: pointer;
  position: relative;
  transition: background-color 180ms ease, color 180ms ease;
}
.algorithm-tree :deep(.p-tree-node-leaf > .p-tree-node-content::before) {
  content: '';
  position: absolute;
  inset: 18% auto 18% 0;
  width: 3px;
  border-radius: 3px;
  background: var(--color-primary);
  transform: scaleY(0);
  transition: transform 180ms cubic-bezier(.2,.75,.3,1), opacity 180ms ease;
  opacity: 0;
}
.algorithm-tree :deep(.p-tree-node-leaf > .p-tree-node-content:hover::before),
.algorithm-tree :deep(.p-tree-node-leaf:focus-visible > .p-tree-node-content::before) {
  transform: scaleY(.65);
  opacity: .5;
}
.algorithm-tree :deep(.p-tree-node-leaf > .p-tree-node-content.p-tree-node-selected::before) {
  transform: scaleY(1);
  opacity: 1;
}
.algorithm-tree :deep(.p-tree-node-content:hover) {
  background: color-mix(in srgb, var(--color-primary-soft) 65%, transparent);
}
.algorithm-tree :deep(.p-tree-node-label) { order: 1; flex: 1 1 auto; min-width: 0; }
.algorithm-tree :deep(.p-tree-node-toggle-button) {
  order: 2;
  margin-inline-start: auto;
  width: 1.4rem;
  height: 1.4rem;
  padding: 0;
  flex-shrink: 0;
  color: var(--color-muted);
}
.algorithm-tree :deep(.p-tree-node-leaf > .p-tree-node-content .p-tree-node-toggle-button) { display: none; }
.algorithm-tree :deep(.p-tree-node:not(.p-tree-node-leaf) > .p-tree-node-content) {
  font-weight: 600;
  color: var(--color-muted);
}
.algorithm-tree :deep(.p-tree-node:not(.p-tree-node-leaf) > .p-tree-node-content:hover) {
  background: color-mix(in srgb, var(--color-primary-soft) 55%, transparent);
  color: var(--color-text);
}
.algorithm-tree :deep(.p-tree-node[aria-selected="true"] > .p-tree-node-content),
.algorithm-tree :deep(.p-tree-node-content.p-tree-node-selected) {
  background: var(--color-primary-soft);
  color: var(--color-primary-hover);
  font-weight: 600;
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
  overflow-wrap: anywhere;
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
@media (pointer: coarse) {
  .algorithm-tree :deep(.p-tree-node-content) { min-height: 44px; }
}
@media (prefers-reduced-motion: reduce) {
  .tree-chevron { transition: none; }
}
</style>
