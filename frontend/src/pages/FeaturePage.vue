<script setup lang="ts">
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistry } from '../app/pipelineRegistry'
import { useAlgorithmRoute } from '../app/useAlgorithmRoute'
import { featureCategory } from '../categories/feature'
import { openCvArtifactCodec } from '../executors/opencv/persistence'
import { OPENCV_ENVIRONMENT } from '../executors/opencv/spec'
import { loadMatchingDemos } from '../samples/definitions/backendDemos'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'

const { algorithmId, selectAlgorithm } = useAlgorithmRoute('features-algorithm', featureCategory.algorithmIds)
</script>

<template>
  <PipelineWorkspace :registry="pipelineRegistry" category-id="feature-extraction" :database="experimentDatabase"
    :artifact-codec="openCvArtifactCodec" :algorithm-id="algorithmId" :executor-id="OPENCV_ENVIRONMENT.id"
    :load-demos="loadMatchingDemos" @select-algorithm="selectAlgorithm" />
  <p class="module-note small muted">
    本期未接入 denseSIFT、SURF、Haar-like 和 Fisher Vector。
    <RouterLink to="/experiments/traditional">传统学习与降维（占位，暂未实现）</RouterLink>
  </p>
</template>

<style scoped>
.module-note { max-width: 1480px; margin: 0 auto; padding: 0 var(--space-4) var(--space-4); }
</style>
