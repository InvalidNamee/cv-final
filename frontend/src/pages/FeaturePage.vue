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
</template>
