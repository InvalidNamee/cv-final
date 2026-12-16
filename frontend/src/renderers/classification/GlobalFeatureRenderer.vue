<script setup lang="ts">
import { computed } from 'vue'
import type { ClassificationResult } from '../../api/classification'
import type { SkippedArtifact } from '../../operations/backend/classification'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

type GlobalFeature = NonNullable<ClassificationResult['featureMaps']>['globalFeature']

const props = defineProps<DataRendererProps>()
const data = useRenderData<GlobalFeature | SkippedArtifact | null>(props)
const feature = computed(() => data.value && 'l2Norm' in data.value ? data.value : undefined)
const skippedReason = computed(() => {
  if (data.value && 'skipped' in data.value) return data.value.reason
  if (data.value === null) return '本次运行未采集全局特征统计'
  return undefined
})
</script>

<template>
  <section v-if="feature" class="wb-stack small" aria-label="全局特征统计">
    <div class="wb-meta-row">
      <code class="wb-code-pill">{{ feature.layerName }}</code>
      <span class="wb-chip wb-chip--accent">维度 {{ feature.shape.join(' × ') }}</span>
    </div>
    <div class="wb-table-wrap">
      <table class="wb-table" aria-label="全局特征向量指标">
        <thead><tr><th>L2 范数</th><th>均值</th><th>标准差</th><th>正激活比例</th></tr></thead>
        <tbody>
          <tr>
            <td>{{ feature.l2Norm.toFixed(3) }}</td>
            <td>{{ feature.mean.toFixed(3) }}</td>
            <td>{{ feature.std.toFixed(3) }}</td>
            <td>{{ (100 * feature.activeRatio).toFixed(1) }}%</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <div v-else class="wb-subblock small muted">{{ skippedReason ?? empty ?? '运行后查看' }}</div>
</template>
