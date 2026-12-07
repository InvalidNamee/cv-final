<script setup lang="ts">
import { nextTick, ref, watch, type Component } from 'vue'
import { PanelRightClose, PanelRightOpen } from 'lucide-vue-next'
import Button from 'primevue/button'
import type { DataStore } from '../../core/data/store'
import type { ParameterField } from '../../core/parameters/parameter-store'
import type { PipelineProjection } from '../../core/pipeline/projection'
import type { RuntimeRegistry } from '../../core/registry/registry'
import type { DataRef } from '../../core/schema/data'
import type { Algorithm } from '../../core/schema/pipeline'
import GlobalControls from './GlobalControls.vue'

const props = defineProps<{
  open: boolean
  algorithm?: Algorithm
  projection?: PipelineProjection
  fields: readonly ParameterField[]
  revision: number
  read: (field: ParameterField) => unknown
  fieldId: (field: ParameterField) => string
  registry: RuntimeRegistry<Component>
  store: DataStore
  refs: Readonly<Record<string, DataRef>>
  selectedOperationId?: string
  selectedOperationIds?: readonly string[]
  hint?: string
  invalid?: boolean
}>()

const emit = defineEmits<{
  'update:open': [open: boolean]
  change: [field: ParameterField, value: unknown]
}>()

const asideRef = ref<HTMLElement>()
watch(() => (props.selectedOperationIds?.length
  ? props.selectedOperationIds.join(',')
  : (props.selectedOperationId ?? '')), async joined => {
  if (!joined || !props.open) return
  await nextTick()
  const ids = joined.split(',').filter(Boolean)
  const target = ids
    .map(id => asideRef.value?.querySelector(`[data-operation="${id}"]`) as HTMLElement | null)
    .find(Boolean)
  if (!target || typeof target.scrollIntoView !== 'function') return
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  target.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' })
})
</script>

<template>
  <aside ref="asideRef" class="panel work-inspector" :class="{ 'is-collapsed': !open }" aria-label="全局控件">
    <div class="sidebar-rail sidebar-rail--right">
      <Button
        class="sidebar-toggle sidebar-toggle--inspector"
        :aria-label="open ? '收起全局控件' : '展开全局控件'"
        :title="open ? '收起全局控件' : '展开全局控件'"
        text
        rounded
        :aria-expanded="open"
        @click="emit('update:open', !open)">
        <template #icon>
          <PanelRightClose v-if="open" :size="18" data-sidebar-icon="right" aria-hidden="true" />
          <PanelRightOpen v-else :size="18" data-sidebar-icon="right" aria-hidden="true" />
        </template>
      </Button>
      <h2 v-if="open" class="sidebar-title">全局控件</h2>
    </div>
    <div v-if="open" class="sidebar-body">
      <GlobalControls :algorithm="algorithm" :projection="projection" :fields="fields" :revision="revision"
        :read="read" :field-id="fieldId" :registry="registry" :store="store" :refs="refs"
        :selected-operation-id="selectedOperationId"
        :selected-operation-ids="selectedOperationIds"
        :hint="hint" :invalid="invalid" @change="(field, value) => emit('change', field, value)" />
    </div>
  </aside>
</template>

<style scoped>
.work-inspector {
  grid-area: inspector;
  padding: var(--space-2);
  min-width: 0;
  max-height: 78dvh;
  overflow: auto;
  position: sticky;
  top: calc(var(--nav-height) + 1rem);
  transition: opacity var(--wb-sidebar-transition, 220ms ease), padding var(--wb-sidebar-transition, 220ms ease);
}
.work-inspector.is-collapsed {
  padding: var(--space-1);
  overflow: hidden;
}
.sidebar-rail {
  display: flex;
  align-items: center;
  min-height: 2rem;
  margin-bottom: var(--space-1);
}
.sidebar-rail--right {
  justify-content: space-between;
  padding-inline-end: 0.42rem;
}
.is-collapsed .sidebar-rail {
  justify-content: center;
  padding-inline-end: 0;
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
.sidebar-body { min-width: 0; animation: sidebar-fade-in 180ms ease; }
@keyframes sidebar-fade-in {
  from { opacity: 0; transform: translateY(2px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
