<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { detectionModels } from '../api/detection'
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistrations } from '../app/pipelineRegistry'
import { createPipelineRegistry } from '../core/registry/registry'
import { configureDetectionCache, detectionVersion } from '../executors/backend/cache'
import { useAlgorithmRoute } from '../app/useAlgorithmRoute'
import { detectionCategory } from '../categories/detection'
import { PYTHON_BACKEND } from '../executors/backend/spec'
import { loadDetectionDemos } from '../samples/definitions/backendDemos'
import DetectionCompare from '../workspace/DetectionCompare.vue'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'
import type { WorkspaceProps } from '../workspace/workspaceProps'

const { algorithmId, selectAlgorithm } = useAlgorithmRoute(
  'detection-algorithm', detectionCategory.algorithmIds)

const registry = shallowRef<WorkspaceProps['registry']>()
const badges = shallowRef<WorkspaceProps['statusBadges']>()
const catalogRequest = new AbortController()
onMounted(async () => {
  try {
    const catalog = await detectionModels(catalogRequest.signal)
    if (catalogRequest.signal.aborted) return
    configureDetectionCache(catalog)
    badges.value = Object.fromEntries(catalog.methods.flatMap(method => {
      const status = !method.availableDevices.length ? '缺依赖' : method.weightReady ? undefined : '待准备'
      return status ? [[method.id, status]] : []
    }))
  } catch {
    if (catalogRequest.signal.aborted) return
    configureDetectionCache()
  }
  registry.value = createPipelineRegistry({
    ...pipelineRegistrations,
    algorithms: pipelineRegistrations.algorithms.map(item => detectionCategory.algorithmIds.includes(item.id)
      ? { ...item, version: detectionVersion(item.id, item.version) } : item),
  })
})
onBeforeUnmount(() => catalogRequest.abort())
</script>

<template>
  <PipelineWorkspace v-if="registry" :registry="registry" category-id="object-detection" :algorithm-id="algorithmId"
    :executor-id="PYTHON_BACKEND.id" :database="experimentDatabase" :load-demos="loadDetectionDemos"
    :status-badges="badges" @select-algorithm="selectAlgorithm">
    <template #after-workspace="{ sampleId, run, output }">
      <DetectionCompare :sample-id="sampleId" :run="run" :output="output" :registry="registry" />
    </template>
  </PipelineWorkspace>
</template>
