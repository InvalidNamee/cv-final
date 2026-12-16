<script setup lang="ts">
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistry } from '../app/pipelineRegistry'
import { useAlgorithmRoute } from '../app/useAlgorithmRoute'
import { basicCategory } from '../categories/basic'
import { openCvArtifactCodec } from '../executors/opencv/persistence'
import { OPENCV_ENVIRONMENT } from '../executors/opencv/spec'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'

const { algorithmId, selectAlgorithm } = useAlgorithmRoute('basic-algorithm', basicCategory.algorithmIds)
</script>

<template>
  <PipelineWorkspace :registry="pipelineRegistry" category-id="basic-image-processing" :database="experimentDatabase"
    :artifact-codec="openCvArtifactCodec" :algorithm-id="algorithmId" :executor-id="OPENCV_ENVIRONMENT.id"
    @select-algorithm="selectAlgorithm" />
</template>
