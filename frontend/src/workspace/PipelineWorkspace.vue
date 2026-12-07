<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import 'katex/dist/katex.min.css'
import 'primeicons/primeicons.css'
import './workbench.css'
import { ChevronRight } from 'lucide-vue-next'
import Drawer from 'primevue/drawer'
import Tree from 'primevue/tree'
import type { TreeNode } from 'primevue/treenode'
import type { RunInput } from '../core/execution/contracts'
import { useWorkspaceStore } from '../stores/workspace-store'
import PipelineWorkspaceSession, { type ToolbarState } from './PipelineWorkspaceSession.vue'
import AlgorithmSidebar from './sidebar/AlgorithmSidebar.vue'
import WorkspaceToolbar from './toolbar/WorkspaceToolbar.vue'
import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps>()
const selection = shallowRef<{ algorithmId: string; categoryId?: string }>()
watch(() => [props.algorithmId, props.categoryId], () => { selection.value = undefined })
const active = computed(() => selection.value ?? { algorithmId: props.algorithmId, categoryId: props.categoryId })
const version = computed(() => active.value.algorithmId === props.algorithmId ? props.version : undefined)
const context = computed(() => JSON.stringify([active.value.categoryId, active.value.algorithmId, version.value, props.executorId]))

const toolbarRef = ref<InstanceType<typeof WorkspaceToolbar>>()
const sessionRef = ref<InstanceType<typeof PipelineWorkspaceSession>>()
const activeSource = shallowRef<RunInput>()
const toolbarState = shallowRef<ToolbarState>({
  running: false,
  ready: false,
  hasNextStep: false,
  hasParameters: false,
  executorLabel: props.registry.executors.get(props.executorId)?.label,
})

const ui = useWorkspaceStore({
  registry: props.registry,
  categoryId: () => active.value.categoryId,
  algorithmId: () => active.value.algorithmId,
  source: activeSource,
})

function selectAlgorithm(node: TreeNode) {
  if (!node.data) return
  ui.drawer.value = undefined
  selection.value = { algorithmId: node.data.algorithmId, categoryId: node.data.categoryId }
}
</script>

<template>
  <main class="page pipeline-workspace">
    <div class="workspace-layout" :class="{ 'library-collapsed': !ui.libraryOpen.value, 'inspector-collapsed': !ui.inspectorOpen.value, narrow: ui.narrow.value }">
      <WorkspaceToolbar ref="toolbarRef" :running="toolbarState.running" :ready="toolbarState.ready"
        :has-next-step="toolbarState.hasNextStep" :next-step-label="toolbarState.nextStepLabel"
        :has-parameters="toolbarState.hasParameters" :has-database="!!database" :narrow="ui.narrow.value"
        :executor-label="toolbarState.executorLabel"
        @open-media="sessionRef?.openMedia()" @run-all="sessionRef?.runAll()" @run-step="sessionRef?.runStep()"
        @reset-parameters="sessionRef?.resetParameters()" @open-cache="sessionRef?.openCache()"
        @open-drawer="ui.drawer.value = $event" />
      <AlgorithmSidebar v-if="!ui.narrow.value" v-model:open="ui.libraryOpen.value" v-model:expanded-keys="ui.expandedGroups.value"
        :tree="ui.tree.value" :selection-keys="ui.selectedAlgorithm.value" @select="selectAlgorithm" />
      <PipelineWorkspaceSession ref="sessionRef" :key="context" v-bind="{ ...props, ...active }" :version="version"
        :narrow="ui.narrow.value" :cache-algorithms="ui.cacheAlgorithms" :expect-sample="!!activeSource"
        v-model:inspector-open="ui.inspectorOpen.value" v-model:drawer="ui.drawer.value"
        @source-change="activeSource = $event" @toolbar-state="toolbarState = $event"
        @focus-sample="toolbarRef?.focusSampleButton()" @focus-cache="toolbarRef?.focusCacheButton()" />
    </div>
    <Drawer v-if="ui.narrow.value" :visible="ui.drawer.value === 'library'" header="算法" position="left"
      @update:visible="visible => { if (!visible && ui.drawer.value === 'library') ui.drawer.value = undefined }">
      <Tree v-model:expanded-keys="ui.expandedGroups.value" :selection-keys="ui.selectedAlgorithm.value"
        :value="ui.tree.value" selection-mode="single" @node-select="selectAlgorithm">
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
    </Drawer>
  </main>
</template>

<style scoped>
.pipeline-workspace { max-width: 1800px; padding: var(--space-3) var(--space-4); }
.workspace-layout {
  display: grid;
  grid-template-columns: var(--library, var(--wb-library-width, 216px)) minmax(0, 1fr) var(--inspector, var(--wb-inspector-width, 276px));
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-areas:
    "toolbar toolbar toolbar"
    "library output inspector";
  column-gap: var(--space-3);
  row-gap: var(--space-3);
  align-items: start;
  transition: grid-template-columns var(--wb-sidebar-transition, 220ms cubic-bezier(0.22, 1, 0.36, 1));
}
.library-collapsed { --library: var(--wb-rail-width, 44px); }
.inspector-collapsed { --inspector: var(--wb-rail-width, 44px); }
.tree-chevron { transition: transform 160ms ease; }
.tree-chevron.is-expanded { transform: rotate(90deg); }
.tree-node-row { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 0.35rem; min-width: 0; }
.compat-tag {
  display: inline-flex;
  align-items: center;
  padding: 0.04rem 0.34rem;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 500;
  color: var(--color-muted);
  background: color-mix(in srgb, var(--color-line) 55%, transparent);
  border: 1px solid var(--color-line);
}
@media (max-width: 800px) {
  .workspace-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      "toolbar"
      "output";
  }
  .pipeline-workspace { padding-inline: var(--space-2); }
}
@media (prefers-reduced-motion: reduce) {
  .tree-chevron { transition: none; }
}
</style>
