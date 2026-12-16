<script setup lang="ts">
import { computed, inject } from 'vue'
import type { GradCam } from '../../api/classification'
import type { SkippedArtifact } from '../../operations/backend/classification'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'
import { classificationActions } from './context'

const props = defineProps<DataRendererProps>()
const raw = useRenderData<GradCam | SkippedArtifact | null>(props)
const cam = computed(() => raw.value && 'overlayBase64' in raw.value ? raw.value : undefined)
const skippedReason = computed(() => raw.value && 'skipped' in raw.value ? raw.value.reason : undefined)
const reference = inject(classificationActions, undefined)?.referenceCam
</script>

<template>
  <section v-if="cam" class="wb-stack small" aria-label="Grad-CAM 归因">
    <div class="wb-meta-row">
      <span class="wb-chip wb-chip--accent">{{ cam.targetLabelZh }} · {{ cam.targetLabel }}</span>
      <code class="wb-code-pill">{{ cam.layerName }}</code>
    </div>
    <div class="cam-comparison">
      <BackendPng :base64="cam.overlayBase64" label="当前类别 Grad-CAM 叠加图" />
      <BackendPng v-if="reference && reference.targetClassIndex !== cam.targetClassIndex"
        :base64="reference.overlayBase64" :label="'首选类别 Grad-CAM 叠加图 · ' + reference.targetLabelZh" />
    </div>
    <BackendPng :base64="cam.heatmapBase64" label="Grad-CAM 热力图" />
  </section>
  <div v-else class="wb-subblock small muted">{{ skippedReason ?? empty ?? '运行并开启 Grad-CAM 后查看' }}</div>
</template>

<style scoped>
.cam-comparison { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: var(--space-2); }
</style>
