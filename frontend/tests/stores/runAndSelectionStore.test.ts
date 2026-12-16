import { computed, ref } from 'vue'
import { expect, test } from 'vitest'
import { pipelineRegistry } from '../../src/app/pipelineRegistry'
import { OPENCV_ENVIRONMENT } from '../../src/executors/opencv/spec'
import { createDataStore } from '../../src/core/data/store'
import type { RunInput } from '../../src/core/execution/contracts'
import { projectPipeline } from '../../src/core/pipeline/projection'
import { resolvePipelineSession, useRunStore } from '../../src/stores/run-store'
import { useSelectionStore } from '../../src/stores/selection-store'

test('run-store and selection-store manage parameters, step cursor, and detail nodes cleanly', () => {
  const store = createDataStore()
  const { plan, definitionError } = resolvePipelineSession(pipelineRegistry, 'harris', OPENCV_ENVIRONMENT.id)
  expect(definitionError).toBe('')
  expect(plan).toBeTruthy()
  const projection = projectPipeline(plan!)

  const source = ref<RunInput>()
  const runStore = useRunStore({
    algorithmId: 'harris',
    categoryId: 'feature-extraction',
    executorId: OPENCV_ENVIRONMENT.id,
    registry: pipelineRegistry,
    store,
    plan,
    definitionError,
  }, {
    source,
    boundRefs: computed(() => ({})),
    sampleIssues: computed(() => []),
    restoringMedia: ref(false),
    getSelectionRevision: () => 0,
    waitForPendingSave: () => undefined,
    abortRecovery: () => {},
  })

  const selectionStore = useSelectionStore({
    plan,
    projection,
    fields: runStore.fields,
    store,
    source,
    refs: runStore.refs,
    readValues: runStore.readValues,
    onSelectOperation: id => runStore.setStepCursor(id),
  })

  expect(runStore.fields.length).toBeGreaterThan(0)
  const firstField = runStore.fields[0]
  const initialValue = runStore.readParameter(firstField)
  runStore.changeParameter(firstField, typeof initialValue === 'number' ? initialValue + 0.01 : initialValue)
  expect(runStore.readParameter(firstField)).not.toBe(initialValue)

  runStore.resetParameters()
  expect(runStore.readParameter(firstField)).toBe(initialValue)

  selectionStore.selectNode('to-gray')
  expect(selectionStore.selectedOperation.value?.id).toBe('to-gray')
  expect(runStore.nextSteps.value[0]).toBe('to-gray')
  expect(selectionStore.detailNodes.value.length).toBeGreaterThan(0)

  selectionStore.selectNode('gray')
  expect(selectionStore.selectedData.value?.id).toBe('gray')
  expect(selectionStore.detailNodes.value).toHaveLength(1)

  selectionStore.selectNode('corners')
  selectionStore.collapseStage('selection')
  runStore.resetParameters()
  expect(selectionStore.isStageCollapsed('selection')).toBe(true)
  expect(selectionStore.selectedId.value).toBe('corners')
  selectionStore.dispose()
  runStore.dispose()
})

test('选择变换主图时可看同一步的矩阵，单选矩阵时仅展示矩阵', () => {
  const plan = pipelineRegistry.resolve('geometric-normalize', OPENCV_ENVIRONMENT.id)
  const selection = useSelectionStore({
    plan, projection: projectPipeline(plan), fields: [], store: createDataStore(),
    source: ref(), refs: computed(() => ({})), readValues: () => ({}),
  })
  selection.selectNode('normalized')
  expect(selection.detailNodes.value.map(entry => entry.data.id)).toEqual(['normalized', 'transform'])
  selection.selectNode('transform')
  expect(selection.detailNodes.value.map(entry => entry.data.id)).toEqual(['transform'])
  selection.dispose()
})

test('selection-store 初始化默认折叠阶段，支持模块摘要、展开并选中及全部展开收起', () => {
  const store = createDataStore()
  const { plan, definitionError } = resolvePipelineSession(pipelineRegistry, 'gabor-bank', OPENCV_ENVIRONMENT.id)
  expect(definitionError).toBe('')
  const projection = projectPipeline(plan!)
  const source = ref<RunInput>()
  const runStore = useRunStore({
    algorithmId: 'gabor-bank',
    categoryId: 'feature-extraction',
    executorId: OPENCV_ENVIRONMENT.id,
    registry: pipelineRegistry,
    store,
    plan,
    definitionError,
  }, {
    source,
    boundRefs: computed(() => ({})),
    sampleIssues: computed(() => []),
    restoringMedia: ref(false),
    getSelectionRevision: () => 0,
    waitForPendingSave: () => undefined,
    abortRecovery: () => {},
  })

  const selection = useSelectionStore({
    plan,
    projection,
    fields: runStore.fields,
    store,
    source,
    refs: runStore.refs,
    readValues: runStore.readValues,
    onSelectOperation: id => runStore.setStepCursor(id),
  })

  expect([...selection.collapsedStages.value]).toEqual(['direction-1', 'direction-2', 'direction-3'])
  expect(selection.selectedOperation.value?.id).toBe('gabor-kernel-0')
  selection.selectNode('stage:direction-2')
  expect(selection.selectedStage.value?.id).toBe('direction-2')
  expect(selection.selectedOperationIds.value).toHaveLength(2)
  expect(selection.detailNodes.value.some(entry => entry.data.id === 'gray')).toBe(true)
  expect(selection.detailNodes.value.some(entry => entry.data.id === 'response-2')).toBe(true)

  selection.expandStageAndSelect('direction-2', 'gabor-kernel-2')
  expect(selection.collapsedStages.value.has('direction-2')).toBe(false)
  expect(selection.selectedOperation.value?.id).toBe('gabor-kernel-2')
  expect(selection.selectedOperationIds.value).toEqual(['gabor-kernel-2'])

  selection.collapseStage('direction-2')
  expect(selection.collapsedStages.value.has('direction-2')).toBe(true)
  expect(selection.selectedStage.value?.id).toBe('direction-2')

  selection.expandAllStages()
  expect(selection.collapsedStages.value.size).toBe(0)
  expect(selection.selectedStage.value).toBeUndefined()
  expect(selection.selectedOperation.value?.id).toBe('gabor-kernel-2')

  selection.collapseAllStages()
  expect(selection.collapsedStages.value.has('direction-2')).toBe(true)
  expect(selection.selectedStage.value?.id).toBe('direction-2')

  selection.dispose()
  runStore.dispose()
})
