<script setup lang="ts">
import type { MatchStatistics } from '../../operations/backend/matching'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

const props = defineProps<DataRendererProps>()
const stats = useRenderData<MatchStatistics>(props)
</script>

<template>
  <section v-if="stats" aria-label="匹配统计与单应性矩阵" class="wb-stack small">
    <BackendPng v-if="stats.imageBase64" :base64="stats.imageBase64" label="RANSAC 内外点对照图" />
    <div class="wb-meta-row">
      <span class="wb-chip">关键点 A {{ stats.keypointsA }} · B {{ stats.keypointsB }}</span>
      <span class="wb-chip">粗匹配 {{ stats.rawMatchCount }} · 比率筛选 {{ stats.goodMatchCount }}</span>
      <span class="wb-chip wb-chip--accent">RANSAC 内点 {{ stats.inlierCount }}（{{ (stats.inlierRatio * 100).toFixed(1) }}%）</span>
      <span v-if="stats.stitchedSize" class="wb-chip">全景 {{ stats.stitchedSize.width }} × {{ stats.stitchedSize.height }}</span>
    </div>
    <div class="wb-table-wrap">
      <table class="wb-table" aria-label="3×3 单应性矩阵">
        <caption>3×3 单应性矩阵 H</caption>
        <tbody>
          <tr v-for="(row, index) in stats.homography" :key="index">
            <td v-for="(value, column) in row" :key="column"><code class="wb-code-pill">{{ value.toPrecision(6) }}</code></td>
          </tr>
        </tbody>
      </table>
    </div>
    <ul class="wb-list" aria-label="匹配分步耗时">
      <li v-for="(ms, step) in stats.timingMs" :key="step" class="wb-list-item">
        <span class="muted">{{ step }}</span>
        <span>{{ ms.toFixed(1) }} ms</span>
      </li>
    </ul>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>
