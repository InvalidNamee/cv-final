import { computed, getCurrentInstance, onBeforeUnmount, onMounted, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import type { TreeNode } from 'primevue/treenode'
import type { RunInput } from '../core/execution/contracts'
import type { RuntimeRegistry } from '../core/registry/registry'
import type { Category, CategoryGroup } from '../core/schema/sample'

export interface WorkspaceStoreOptions {
  registry: RuntimeRegistry
  categoryId?: MaybeRefOrGetter<string | undefined>
  algorithmId: MaybeRefOrGetter<string>
  source: Ref<RunInput | undefined>
  statusBadges?: MaybeRefOrGetter<Readonly<Partial<Record<string, string>>> | undefined>
}

export function useWorkspaceStore(options: WorkspaceStoreOptions) {
  const { registry, source } = options

  const mediaOpen = ref(false)
  const libraryOpen = ref(true)
  const inspectorOpen = ref(true)
  const cacheOpen = ref(false)
  const drawer = ref<'library' | 'inspector'>()
  const narrow = ref(false)

  let breakpoint: MediaQueryList | undefined
  function resize() {
    narrow.value = !!breakpoint?.matches
    if (!narrow.value) drawer.value = undefined
  }

  function bindBreakpoint() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    breakpoint = window.matchMedia('(max-width: 800px)')
    breakpoint.addEventListener('change', resize)
    resize()
  }

  function dispose() {
    breakpoint?.removeEventListener('change', resize)
    breakpoint = undefined
  }

  if (getCurrentInstance()) {
    onMounted(bindBreakpoint)
    onBeforeUnmount(dispose)
  }

  function defaultExpandedKeys(categoryId?: string) {
    return Object.fromEntries(
      (categoryId ? [registry.categories.get(categoryId)] : [...registry.categories.values()])
        .filter((category): category is Category => !!category)
        .flatMap(category => [category.id, ...category.groups.map(group => category.id + ':' + group.id)])
        .map(key => [key, true]),
    )
  }

  function algorithmLeaves(category: Category, group: CategoryGroup, activeCategoryId?: string): TreeNode[] {
    return group.algorithmIds.flatMap(id => {
      const entry = registry.algorithm(id)
      if (!entry) return []
      const allowed = category.id !== activeCategoryId || !source.value
        || registry.compatibleAlgorithms(source.value.sample, category.id).some(candidate => candidate.id === id)
      return [{
        key: category.id + ':' + group.id + ':' + id,
        label: entry.name,
        data: { categoryId: category.id, algorithmId: id, compatible: allowed, statusBadge: toValue(options.statusBadges)?.[id] },
      }]
    })
  }

  function groupNode(category: Category, group: CategoryGroup, activeCategoryId?: string): TreeNode {
    return {
      key: category.id + ':' + group.id,
      label: group.name,
      selectable: false,
      children: algorithmLeaves(category, group, activeCategoryId),
    }
  }

  const tree = computed<TreeNode[]>(() => {
    const activeCategoryId = toValue(options.categoryId)
    const categories = activeCategoryId
      ? [registry.categories.get(activeCategoryId)].filter((item): item is Category => !!item)
      : [...registry.categories.values()]
    if (activeCategoryId) return categories.flatMap(category => category.groups.map(group => groupNode(category, group, activeCategoryId)))
    return categories.map(category => ({
      key: category.id,
      label: category.name,
      selectable: false,
      children: category.groups.map(group => groupNode(category, group, activeCategoryId)),
    }))
  })

  const expandedGroups = ref<Record<string, boolean>>(defaultExpandedKeys(toValue(options.categoryId)))
  watch(() => toValue(options.categoryId), nextCategoryId => {
    expandedGroups.value = { ...defaultExpandedKeys(nextCategoryId), ...expandedGroups.value }
  })

  const selectedAlgorithm = computed(() => {
    const activeCategoryId = toValue(options.categoryId)
    const activeAlgorithmId = toValue(options.algorithmId)
    const selected: Record<string, boolean> = {}
    const categories = activeCategoryId
      ? [registry.categories.get(activeCategoryId)]
      : [...registry.categories.values()]
    for (const category of categories) {
      const group = category?.groups.find(item => item.algorithmIds.includes(activeAlgorithmId))
      if (category && group) selected[category.id + ':' + group.id + ':' + activeAlgorithmId] = true
    }
    return selected
  })

  const cacheAlgorithms = [...new Set([...registry.categories.values()].flatMap(category => category.algorithmIds))]
    .flatMap(id => {
      const value = registry.algorithm(id)
      return value ? [{ id, name: value.name }] : []
    })

  return {
    mediaOpen,
    libraryOpen,
    inspectorOpen,
    cacheOpen,
    drawer,
    narrow,
    tree,
    expandedGroups,
    selectedAlgorithm,
    cacheAlgorithms,
    bindBreakpoint,
    dispose,
  }
}
