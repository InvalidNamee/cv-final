<script setup lang="ts">
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistry } from '../app/pipelineRegistry'
import { openCvArtifactCodec } from '../executors/opencv/persistence'
import { OPENCV_ENVIRONMENT } from '../executors/opencv/spec'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'
</script>

<template>
  <PipelineWorkspace :registry="pipelineRegistry" category-id="feature-extraction" :database="experimentDatabase" :artifact-codec="openCvArtifactCodec" algorithm-id="harris" :executor-id="OPENCV_ENVIRONMENT.id" />
  <p class="module-note small muted">
    本期未接入 LBP、HOG、SIFT、denseSIFT、SURF、Haar-like 和 Fisher Vector。
    <RouterLink to="/experiments/traditional">传统学习与降维（占位，暂未实现）</RouterLink>
  </p>
</template>

<style scoped>
.module-note { max-width: 1480px; margin: 0 auto; padding: 0 var(--space-4) var(--space-4); }
</style>
