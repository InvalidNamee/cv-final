<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { segmentationModels } from '../api/segmentation'
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistrations } from '../app/pipelineRegistry'
import { createPipelineRegistry } from '../core/registry/registry'
import { configureSegmentationCache, segmentationVersion } from '../executors/backend/cache'
import { useAlgorithmRoute } from '../app/useAlgorithmRoute'
import { segmentationCategory } from '../categories/segmentation'
import { PYTHON_BACKEND } from '../executors/backend/spec'
import { loadSegmentationDemos } from '../samples/definitions/backendDemos'
import SegmentationCompare from '../workspace/SegmentationCompare.vue'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'
import type { WorkspaceProps } from '../workspace/workspaceProps'

const { algorithmId, selectAlgorithm } = useAlgorithmRoute(
  'segmentation-algorithm', segmentationCategory.algorithmIds)

const registry = shallowRef<WorkspaceProps['registry']>()
const badges = shallowRef<WorkspaceProps['statusBadges']>()
const catalogRequest = new AbortController()
onMounted(async () => {
  try {
    const catalog = await segmentationModels(catalogRequest.signal)
    if (catalogRequest.signal.aborted) return
    configureSegmentationCache(catalog)
    badges.value = Object.fromEntries(catalog.methods.flatMap(method => {
      const status = !method.availableDevices.length ? '缺依赖' : method.weightReady ? undefined : '待准备'
      return status ? [[method.id, status]] : []
    }))
  } catch {
    if (catalogRequest.signal.aborted) return
    configureSegmentationCache()
  }
  registry.value = createPipelineRegistry({
    ...pipelineRegistrations,
    algorithms: pipelineRegistrations.algorithms.map(item => segmentationCategory.algorithmIds.includes(item.id)
      ? { ...item, version: segmentationVersion(item.id, item.version) } : item),
  })
})
onBeforeUnmount(() => catalogRequest.abort())
</script>

<template>
  <PipelineWorkspace v-if="registry" :registry="registry" category-id="image-segmentation" :algorithm-id="algorithmId"
    :executor-id="PYTHON_BACKEND.id" :database="experimentDatabase" :load-demos="loadSegmentationDemos"
    :status-badges="badges" @select-algorithm="selectAlgorithm">
    <template #after-workspace="{ sampleId, run, output }">
      <SegmentationCompare :sample-id="sampleId" :run="run" :output="output" :registry="registry" />
    </template>
  </PipelineWorkspace>
</template>
