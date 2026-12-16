<script setup lang="ts">
import { computed, ref, shallowRef, useSlots, watch } from 'vue'
import 'katex/dist/katex.min.css'
import 'primeicons/primeicons.css'
import './workbench.css'
import Drawer from 'primevue/drawer'
import AlgorithmTree from './sidebar/AlgorithmTree.vue'
import type { TreeNode } from 'primevue/treenode'
import type { RunInput } from '../core/execution/contracts'
import { useWorkspaceStore } from '../stores/workspace-store'
import PipelineWorkspaceSession, { type ToolbarState } from './PipelineWorkspaceSession.vue'
import AlgorithmSidebar from './sidebar/AlgorithmSidebar.vue'
import WorkspaceToolbar from './toolbar/WorkspaceToolbar.vue'
import type { WorkspaceProps } from './workspaceProps'

const props = defineProps<WorkspaceProps>()
const slots = useSlots()
const hasAfterWorkspace = computed(() => Boolean(slots['after-workspace']))
const emit = defineEmits<{ 'select-algorithm': [algorithmId: string, categoryId?: string] }>()
const selection = shallowRef<{ algorithmId: string; categoryId?: string }>()
watch(() => [props.algorithmId, props.categoryId], () => { selection.value = undefined })
const active = computed(() => selection.value ?? { algorithmId: props.algorithmId, categoryId: props.categoryId })
const version = computed(() => active.value.algorithmId === props.algorithmId ? props.version : undefined)
const executorId = computed(() => props.registry.algorithm(active.value.algorithmId, version.value)?.executorId ?? props.executorId)
const context = computed(() => JSON.stringify([active.value.categoryId, active.value.algorithmId, version.value, executorId.value]))

const toolbarRef = ref<InstanceType<typeof WorkspaceToolbar>>()
const sessionRef = ref<InstanceType<typeof PipelineWorkspaceSession>>()
const activeSource = shallowRef<RunInput>()
const toolbarState = shallowRef<ToolbarState>({
  running: false,
  ready: false,
  hasNextStep: false,
  hasParameters: false,
  executorLabel: props.registry.executors.get(executorId.value)?.label,
})

const ui = useWorkspaceStore({
  registry: props.registry,
  categoryId: () => active.value.categoryId,
  algorithmId: () => active.value.algorithmId,
  statusBadges: () => props.statusBadges,
  source: activeSource,
})

function selectAlgorithm(node: TreeNode) {
  if (!node.data) return
  ui.drawer.value = undefined
  const id = String(node.data.algorithmId)
  selection.value = { algorithmId: id, categoryId: node.data.categoryId }
  emit('select-algorithm', id, node.data.categoryId)
}
</script>

<template>
  <main class="page pipeline-workspace">
    <div class="workspace-layout" :class="{ 'library-collapsed': !ui.libraryOpen.value, 'inspector-collapsed': !ui.inspectorOpen.value, 'has-after': hasAfterWorkspace, narrow: ui.narrow.value }">
      <WorkspaceToolbar ref="toolbarRef" :running="toolbarState.running" :ready="toolbarState.ready"
        :has-next-step="toolbarState.hasNextStep" :next-step-label="toolbarState.nextStepLabel"
        :has-parameters="toolbarState.hasParameters" :has-database="!!database" :narrow="ui.narrow.value"
        :executor-label="toolbarState.executorLabel"
        @open-media="sessionRef?.openMedia()" @run-all="sessionRef?.runAll()" @run-step="sessionRef?.runStep()"
        @reset-parameters="sessionRef?.resetParameters()" @open-cache="sessionRef?.openCache()"
        @open-drawer="ui.drawer.value = $event" />
      <AlgorithmSidebar v-if="!ui.narrow.value" v-model:open="ui.libraryOpen.value" v-model:expanded-keys="ui.expandedGroups.value"
        :tree="ui.tree.value" :selection-keys="ui.selectedAlgorithm.value" @select="selectAlgorithm" />
      <PipelineWorkspaceSession ref="sessionRef" :key="context" v-bind="{ ...props, ...active }" :version="version" :executor-id="executorId"
        :narrow="ui.narrow.value" :cache-algorithms="ui.cacheAlgorithms" :expect-sample="!!activeSource"
        v-model:inspector-open="ui.inspectorOpen.value" v-model:drawer="ui.drawer.value"
        @source-change="activeSource = $event" @toolbar-state="toolbarState = $event"
        @focus-sample="toolbarRef?.focusSampleButton()" @focus-cache="toolbarRef?.focusCacheButton()" />
      <div v-if="hasAfterWorkspace" class="workspace-after">
        <slot name="after-workspace" :sample-id="activeSource?.sample.id" :run="sessionRef?.currentRun"
          :output="sessionRef?.finalOutput" />
      </div>
    </div>
    <Drawer v-if="ui.narrow.value" :visible="ui.drawer.value === 'library'" header="算法" :pt="{ root: { 'aria-label': '算法' } }" position="left"
      @update:visible="visible => { if (!visible && ui.drawer.value === 'library') ui.drawer.value = undefined }">
      <AlgorithmTree v-model:expanded-keys="ui.expandedGroups.value" :selection-keys="ui.selectedAlgorithm.value"
        :tree="ui.tree.value" @select="selectAlgorithm" />
    </Drawer>
  </main>
</template>

<style scoped>
.pipeline-workspace { width: 100%; min-width: 0; max-width: 1800px; padding: var(--space-3) var(--space-4); }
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
.workspace-layout.has-after {
  grid-template-rows: auto auto minmax(0, 1fr);
  grid-template-areas:
    "toolbar toolbar toolbar"
    "library output inspector"
    "library after inspector";
}
.workspace-after {
  grid-area: after;
  min-width: 0;
}
@media (max-width: 800px) {
  .workspace-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      "toolbar"
      "output";
  }
  .workspace-layout.has-after {
    grid-template-rows: auto auto minmax(0, 1fr);
    grid-template-areas:
      "toolbar"
      "output"
      "after";
  }
  .pipeline-workspace { padding-inline: var(--space-2); }
}
</style>
