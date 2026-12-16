<script setup lang="ts">
import { computed } from 'vue'
import type { ClassificationResult } from '../../api/classification'
import type { SkippedArtifact } from '../../operations/backend/classification'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

type StageFeature = NonNullable<ClassificationResult['featureMaps']>['stages'][number]

const props = defineProps<DataRendererProps>()
const data = useRenderData<StageFeature | SkippedArtifact | null>(props)
const stage = computed(() => data.value && 'meanMapBase64' in data.value ? data.value : undefined)
const skippedReason = computed(() => {
  if (data.value && 'skipped' in data.value) return data.value.reason
  if (data.value === null) return '本次运行未生成特征图'
  return undefined
})
</script>

<template>
  <section v-if="stage" class="wb-stack small" :aria-label="stage.label">
    <div class="wb-meta-row">
      <span class="wb-chip wb-chip--accent">{{ stage.label }}</span>
      <code class="wb-code-pill">{{ stage.layerName }}</code>
      <span class="wb-chip wb-chip--muted">{{ stage.shape.join(' × ') }}</span>
    </div>
    <div class="feature-visuals">
      <BackendPng :base64="stage.meanMapBase64" :label="stage.label + '均值热力图'" />
      <BackendPng :base64="stage.topChannelsBase64" :label="'高响应通道 ' + stage.topChannelIndices.join('、')" />
    </div>
    <div class="wb-meta-row">
      <span class="wb-chip">均值 {{ stage.activationSummary.mean.toFixed(3) }}</span>
      <span class="wb-chip">标准差 {{ stage.activationSummary.std.toFixed(3) }}</span>
      <span class="wb-chip">正激活 {{ (100 * stage.activationSummary.activeRatio).toFixed(1) }}%</span>
    </div>
  </section>
  <div v-else class="wb-subblock small muted">{{ skippedReason ?? empty ?? '运行后查看' }}</div>
</template>

<style scoped>
.feature-visuals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9.5rem), 1fr));
  gap: var(--space-2);
}
</style>
