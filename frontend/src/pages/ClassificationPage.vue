<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { classificationModels } from '../api/classification'
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistry } from '../app/pipelineRegistry'
import { useAlgorithmRoute } from '../app/useAlgorithmRoute'
import { classificationCategory } from '../categories/classification'
import { PYTHON_BACKEND } from '../executors/backend/spec'
import { loadClassificationDemos } from '../samples/definitions/backendDemos'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'
import type { WorkspaceProps } from '../workspace/workspaceProps'

const { algorithmId, selectAlgorithm } = useAlgorithmRoute('classification-algorithm', classificationCategory.algorithmIds)

const badges = shallowRef<WorkspaceProps['statusBadges']>()
const catalogRequest = new AbortController()
onMounted(async () => {
  try {
    const catalog = await classificationModels(catalogRequest.signal)
    badges.value = Object.fromEntries(catalog.models.flatMap(model => {
      const status = !model.availableDevices.length ? '缺依赖' : model.weightReady ? undefined : '待准备'
      return status ? [[model.id, status]] : []
    }))
  } catch {
    // The shared workbench reports request failures when loading or running a sample.
  }
})
onBeforeUnmount(() => catalogRequest.abort())
</script>

<template>
  <PipelineWorkspace :registry="pipelineRegistry" category-id="image-classification" :algorithm-id="algorithmId"
    :executor-id="PYTHON_BACKEND.id" :database="experimentDatabase" :load-demos="loadClassificationDemos"
    :status-badges="badges" @select-algorithm="selectAlgorithm" />
</template>
