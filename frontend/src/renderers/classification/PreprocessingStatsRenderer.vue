<script setup lang="ts">
import type { ClassificationResult } from '../../api/classification'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'
const props = defineProps<DataRendererProps>()
const result = useRenderData<ClassificationResult['preprocessing']>(props)
const channels = ['R', 'G', 'B'] as const
const stats = ['min', 'max', 'mean', 'std'] as const
</script>

<template>
  <section v-if="result" class="wb-stack small" aria-label="预处理与归一化统计">
    <BackendPng :base64="result.cropImageBase64" label="模型裁剪图 224 × 224" />
    <div class="wb-meta-row">
      <span class="wb-chip wb-chip--accent">张量 {{ result.tensorShape.join(' × ') }}</span>
      <span class="wb-chip wb-chip--muted">μ [{{ result.mean.join(', ') }}]</span>
      <span class="wb-chip wb-chip--muted">σ [{{ result.std.join(', ') }}]</span>
    </div>
    <div class="wb-table-wrap">
      <table class="wb-table" aria-label="归一化通道统计">
        <thead><tr><th>通道</th><th>最小</th><th>最大</th><th>均值</th><th>标准差</th></tr></thead>
        <tbody v-for="(kind, key) in { rawStats: '归一化前', normalizedStats: '归一化后' }" :key="key">
          <tr><th colspan="5">{{ kind }}</th></tr>
          <tr v-for="channel in channels" :key="channel">
            <th scope="row">{{ channel }}</th>
            <td v-for="stat in stats" :key="stat">{{ result[key][channel][stat].toFixed(3) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>
