import { computed, getCurrentInstance, reactive, ref, watch, type ComputedRef, type Ref } from 'vue'
import type { DataStore } from '../core/data/store'
import type { RunInput } from '../core/execution/contracts'
import type { ParameterField } from '../core/parameters/parameter-store'
import type { PipelineProjection, ProjectedStage } from '../core/pipeline/projection'
import type { ResolvedPipeline } from '../core/pipeline/resolve'
import type { DataRef } from '../core/schema/data'
import type { DataNode } from '../core/schema/pipeline'
import { provideArtifactSelection } from '../renderers/shared/artifactSelection'
import { matrix, valueAt } from '../renderers/shared/artifactValues'

export interface SelectionStoreOptions {
  plan?: ResolvedPipeline
  projection?: PipelineProjection
  fields: readonly ParameterField[]
  store: DataStore
  source: Ref<RunInput | undefined>
  refs: ComputedRef<Record<string, DataRef>>
  readValues: (operationId?: string) => Readonly<Record<string, unknown>>
  onSelectOperation?: (operationId?: string) => void
}

export function useSelectionStore(options: SelectionStoreOptions) {
  const { plan, projection, fields, store, source, refs, readValues, onSelectOperation } = options
  const algorithm = plan?.algorithm

  function belongsTo(field: ParameterField, id?: string) {
    if (field.operationId) return field.operationId === id
    const bindings = algorithm?.parameterBindings?.[field.spec.id]
    return bindings?.length ? bindings.some(binding => binding.operationNodeId === id) : !id
  }

  const collapsibleStages = (projection?.stages ?? []).filter(stage => stage.collapsible)
  const stageMap = new Map(collapsibleStages.map(stage => [stage.id, stage]))
  const opToStage = new Map<string, ProjectedStage>()
  const dataToStage = new Map<string, ProjectedStage>()
  for (const stage of collapsibleStages) {
    for (const opId of stage.operationNodeIds) opToStage.set(opId, stage)
    for (const dataId of stage.internalDataNodeIds) dataToStage.set(dataId, stage)
  }

  const collapsedStages = ref<Set<string>>(new Set(
    collapsibleStages.filter(stage => stage.defaultCollapsed).map(stage => stage.id),
  ))

  const initialOpId = projection?.graph.find(op => fields.some(field => belongsTo(field, op.id)))?.id
  const initialStage = initialOpId ? opToStage.get(initialOpId) : undefined
  const initialSelectedId = initialStage && collapsedStages.value.has(initialStage.id)
    ? 'stage:' + initialStage.id
    : initialOpId

  const selectedId = ref<string | undefined>(initialSelectedId)

  const selectedStage = computed<ProjectedStage | undefined>(() => {
    const id = selectedId.value
    if (!id?.startsWith('stage:')) return undefined
    return stageMap.get(id.slice('stage:'.length))
  })

  const selectedOperation = computed(() => {
    if (selectedStage.value) return undefined
    return projection?.graph.find(op =>
      op.id === selectedId.value || op.id === projection.producers[selectedId.value ?? ''])
  })

  const selectedData = computed(() => {
    if (selectedStage.value) return undefined
    return plan?.data.get(selectedId.value ?? '')
  })

  const selectedOperationIds = computed<readonly string[]>(() => {
    if (selectedStage.value) return selectedStage.value.operationNodeIds
    if (selectedOperation.value) return [selectedOperation.value.id]
    return []
  })

  const selectedStep = computed(() => {
    if (selectedStage.value) return undefined
    const id = selectedOperation.value?.id
    const step = projection?.steps.find(item => item.operationId === id)
    if (step || !id) return step
    const operation = plan?.operations.get(id)
    const presentation = { ...operation?.definition.presentation, ...operation?.node.presentationOverrides }
    return {
      id,
      label: selectedOperation.value!.label,
      operationId: id,
      nodes: [],
      presentation,
      explainers: presentation.explainers ?? [],
    }
  })

  // 同步展示产生主数据时的统计、矩阵和证据，保持详情可追溯。
  const consumed = new Set(projection?.graph.flatMap(op => op.inputs.map(input => input.data.id)))
  const auxiliary = (id: string) => !consumed.has(id) && !algorithm?.pipeline.outputNodeIds.includes(id)
  const detailNodes = computed<{ port: string; data: DataNode }[]>(() => {
    if (selectedStage.value) {
      const stage = selectedStage.value
      const entries: { port: string; data: DataNode }[] = []
      for (const id of stage.inputNodeIds) {
        const data = plan?.data.get(id)
        if (data) entries.push({ port: '模块输入 · ' + data.label, data })
      }
      const outputs = stage.previewNodeIds.length ? stage.previewNodeIds : stage.outputNodeIds
      for (const id of outputs) {
        const data = plan?.data.get(id)
        if (data) entries.push({ port: '代表产物 · ' + data.label, data })
      }
      return entries
    }
    if (selectedData.value) {
      const data = selectedData.value
      const entries = [{ port: '数据', data }]
      if (!auxiliary(data.id)) {
        for (const output of selectedOperation.value?.outputs ?? []) {
          if (auxiliary(output.data.id)) entries.push({ port: '辅助 · ' + output.data.label, data: output.data })
        }
      }
      return entries
    }
    return [
      ...(selectedOperation.value?.inputs.map(entry => ({ ...entry, port: '输入 · ' + entry.port })) ?? []),
      ...(selectedOperation.value?.outputs.map(entry => ({ ...entry, port: '输出 · ' + entry.port })) ?? []),
    ]
  })

  const inspectedValues = computed(() => readValues(selectedOperation.value?.id))

  const artifactSelection = getCurrentInstance()
    ? provideArtifactSelection()
    : reactive<ReturnType<typeof provideArtifactSelection>>({ gray: 0 })

  const stopSourceWatch = watch(source, () => {
    artifactSelection.pixel = undefined
    artifactSelection.gray = 0
    artifactSelection.outputGray = undefined
  })

  const stopPixelWatch = watch(() => [artifactSelection.pixel, refs.value.gray] as const, ([pixel, gray]) => {
    if (!pixel || !gray) return
    const image = matrix(store.read(gray))
    if (!image || pixel.x >= image.cols || pixel.y >= image.rows) return
    artifactSelection.gray = valueAt(image, pixel.x, pixel.y)
    artifactSelection.outputGray = undefined
  })

  function stageForOperation(operationId: string) {
    return opToStage.get(operationId)
  }

  function isStageCollapsed(stageId: string) {
    return collapsedStages.value.has(stageId)
  }

  function preferredOperationForStage(stage: ProjectedStage) {
    return stage.operationNodeIds.find(opId => fields.some(field => belongsTo(field, opId)))
      ?? stage.operationNodeIds[0]
  }

  function selectNode(id: string) {
    selectedId.value = id
    if (!id.startsWith('stage:')) {
      onSelectOperation?.(selectedOperation.value?.id)
    }
  }

  function collapseStage(stageId: string) {
    const stage = stageMap.get(stageId)
    if (!stage || !stage.collapsible) return
    if (!collapsedStages.value.has(stageId)) {
      const next = new Set(collapsedStages.value)
      next.add(stageId)
      collapsedStages.value = next
    }
    if (selectedId.value && !selectedId.value.startsWith('stage:')) {
      const owning = opToStage.get(selectedId.value) ?? dataToStage.get(selectedId.value)
      if (owning?.id === stageId) {
        selectedId.value = 'stage:' + stageId
      }
    }
  }

  function expandStage(stageId: string) {
    const stage = stageMap.get(stageId)
    if (!stage) return
    if (collapsedStages.value.has(stageId)) {
      const next = new Set(collapsedStages.value)
      next.delete(stageId)
      collapsedStages.value = next
    }
    if (selectedId.value === 'stage:' + stageId) {
      const targetOp = preferredOperationForStage(stage)
      if (targetOp) selectNode(targetOp)
    }
  }

  function toggleStage(stageId: string) {
    if (collapsedStages.value.has(stageId)) expandStage(stageId)
    else collapseStage(stageId)
  }

  function expandStageAndSelect(stageId: string, operationId: string) {
    if (collapsedStages.value.has(stageId)) {
      const next = new Set(collapsedStages.value)
      next.delete(stageId)
      collapsedStages.value = next
    }
    selectNode(operationId)
  }

  function expandAllStages() {
    if (collapsedStages.value.size === 0) return
    const currentStage = selectedStage.value
    collapsedStages.value = new Set()
    if (currentStage) {
      const targetOp = preferredOperationForStage(currentStage)
      if (targetOp) selectNode(targetOp)
    }
  }

  function collapseAllStages() {
    const next = new Set(collapsibleStages.map(stage => stage.id))
    collapsedStages.value = next
    if (selectedId.value && !selectedId.value.startsWith('stage:')) {
      const owning = opToStage.get(selectedId.value) ?? dataToStage.get(selectedId.value)
      if (owning && next.has(owning.id)) {
        selectedId.value = 'stage:' + owning.id
      }
    }
  }

  function dispose() {
    stopSourceWatch()
    stopPixelWatch()
  }

  return {
    selectedId,
    collapsedStages,
    selectedStage,
    selectedOperation,
    selectedOperationIds,
    selectedData,
    selectedStep,
    detailNodes,
    inspectedValues,
    artifactSelection,
    stageForOperation,
    isStageCollapsed,
    selectNode,
    toggleStage,
    collapseStage,
    expandStage,
    expandStageAndSelect,
    expandAllStages,
    collapseAllStages,
    dispose,
  }
}
