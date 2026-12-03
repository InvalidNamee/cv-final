<script setup lang="ts">
import { experimentDatabase } from '../app/experimentDatabase'
import { pipelineRegistry } from '../app/pipelineRegistry'
import { openCvArtifactCodec } from '../executors/opencv/persistence'
import { OPENCV_ENVIRONMENT } from '../executors/opencv/spec'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'
</script>

<template><PipelineWorkspace :registry="pipelineRegistry" category-id="edge-detection" :database="experimentDatabase" :artifact-codec="openCvArtifactCodec" algorithm-id="canny" :executor-id="OPENCV_ENVIRONMENT.id" /></template>
