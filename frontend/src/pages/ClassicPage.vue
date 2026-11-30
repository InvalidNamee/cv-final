<script setup lang="ts">
import { pipelineRegistry } from '../app/pipelineRegistry'
import { OPENCV_ENVIRONMENT } from '../executors/opencv/spec'
import PipelineWorkspace from '../workspace/PipelineWorkspace.vue'
</script>

<template><PipelineWorkspace :registry="pipelineRegistry" algorithm-id="canny" :executor-id="OPENCV_ENVIRONMENT.id" /></template>
