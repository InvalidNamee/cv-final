import { ref } from 'vue'
import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import type { RunInput } from '../../src/core/execution/contracts'
import { useWorkspaceStore } from '../../src/stores/workspace-store'

test('workspace-store constructs algorithm tree, selection, and expanded groups for a category', () => {
  const source = ref<RunInput>()
  const workspace = useWorkspaceStore({
    registry: pipelineRegistry,
    categoryId: 'feature-extraction',
    algorithmId: 'harris',
    source,
  })

  expect(workspace.libraryOpen.value).toBe(true)
  expect(workspace.inspectorOpen.value).toBe(true)
  expect(workspace.tree.value.map(node => node.label)).toEqual(['角点与局部特征', '纹理与梯度', '汇聚与聚类', '特征匹配与拼接'])
  expect(workspace.selectedAlgorithm.value).toEqual({
    'feature-extraction:corners-local:harris': true,
  })
  expect(workspace.expandedGroups.value['feature-extraction:corners-local']).toBe(true)
  expect(workspace.cacheAlgorithms.length).toBeGreaterThan(10)
})

test('workspace-store tracks narrow breakpoint and clears drawer when returning to desktop width', () => {
  const listeners: Array<() => void> = []
  let matches = true
  const originalMatchMedia = window.matchMedia
  window.matchMedia = (() => ({
    get matches() { return matches },
    addEventListener: (_: string, fn: () => void) => { listeners.push(fn) },
    removeEventListener: (_: string, fn: () => void) => {
      const index = listeners.indexOf(fn)
      if (index >= 0) listeners.splice(index, 1)
    },
  })) as unknown as typeof window.matchMedia

  try {
    const workspace = useWorkspaceStore({
      registry: pipelineRegistry,
      categoryId: 'edge-detection',
      algorithmId: 'canny',
      source: ref<RunInput>(),
    })
    workspace.bindBreakpoint()
    expect(workspace.narrow.value).toBe(true)

    workspace.drawer.value = 'library'
    matches = false
    listeners.forEach(fn => fn())
    expect(workspace.narrow.value).toBe(false)
    expect(workspace.drawer.value).toBeUndefined()

    workspace.dispose()
    expect(listeners).toHaveLength(0)
  } finally {
    window.matchMedia = originalMatchMedia
  }
})
