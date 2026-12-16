<script setup lang="ts">
import { computed } from 'vue'
import type { DetectionOutputPayload } from '../../operations/backend/detection'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

const props = defineProps<DataRendererProps>()
const result = useRenderData<DetectionOutputPayload>(props)

const paramLabels: Record<string, string> = {
  scoreThreshold: '分数阈值', nmsThreshold: 'IoU 阈值', maxDetections: '最大检测数',
  scale: '缩放步长', winStride: '窗口步幅', strategy: '预设', maxCandidates: 'Top-N',
}
const candidates = computed(() => result.value?.kind === 'candidates')
const timing = computed(() => {
  const value = result.value?.timingMs
  return value ? `总耗时 ${value.totalMs.toFixed(1)} ms · 推理 ${value.inferenceMs.toFixed(1)} ms` : ''
})
</script>

<template>
  <section v-if="result" class="wb-stack small" :aria-label="candidates ? '候选区域' : '检测结果'">
    <div class="wb-meta-row">
      <span class="wb-chip wb-chip--accent">{{ result.backend.toUpperCase() }} · {{ result.timingMs.totalMs.toFixed(1) }} ms</span>
      <span v-if="candidates" class="wb-chip wb-chip--muted">候选区域 · 不计入检测结果</span>
      <span v-else class="wb-chip wb-chip--muted">检测结果 · {{ result.detectionCount }} 个框</span>
      <span v-for="(value, key) in result.params" :key="key" class="wb-chip wb-chip--muted">
        {{ paramLabels[key] ?? key }} {{ value }}
      </span>
    </div>
    <p v-if="result.deviceFallback" class="wb-note">{{ result.deviceFallback }}</p>

    <div class="detection-figure">
      <BackendPng :base64="result.imageBase64" :label="candidates ? '候选框叠加图' : '检测框叠加图'" />
    </div>

    <template v-if="candidates">
      <div class="wb-meta-row">
        <span class="wb-chip">候选总数 {{ result.candidates?.total ?? 0 }}</span>
        <span class="wb-chip">展示 {{ result.candidates?.shown ?? 0 }}</span>
      </div>
      <p class="small muted">候选区域只是可能的物体位置，没有预测类别与置信度，不属于检测结果。</p>
      <div v-if="result.candidates?.boxes.length" class="wb-table-wrap">
        <table class="wb-table" aria-label="候选框坐标">
          <thead><tr><th>序号</th><th>x</th><th>y</th><th>宽</th><th>高</th></tr></thead>
          <tbody>
            <tr v-for="(box, index) in result.candidates.boxes.slice(0, 12)" :key="index">
              <th scope="row">{{ index + 1 }}</th>
              <td v-for="(value, position) in box" :key="position">{{ Math.round(value) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else>
      <div class="wb-meta-row">
        <span class="wb-chip">检测数 {{ result.detectionCount }}</span>
        <span class="wb-chip wb-chip--muted">{{ timing }}</span>
      </div>
      <p v-if="result.empty" class="wb-empty-note" role="status">未检出目标。{{ result.message ?? '' }}</p>
      <div v-else class="wb-table-wrap">
        <table class="wb-table" aria-label="检测框明细">
          <thead><tr><th>类别</th><th>置信度</th><th>框（x1, y1 → x2, y2）</th></tr></thead>
          <tbody>
            <tr v-for="(entry, index) in result.detections" :key="index">
              <th scope="row">{{ entry.labelZh }} · {{ entry.label }}</th>
              <td>{{ (entry.score * 100).toFixed(1) }}%</td>
              <td class="numeric">{{ entry.box.map(value => Math.round(value)).join(', ') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>

<style scoped>
.detection-figure :deep(img) { max-height: 22rem; object-fit: contain; }
.wb-note {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  border-left: 3px solid var(--color-primary);
  background: var(--color-stage);
  border-radius: var(--radius-sm);
  color: var(--color-muted);
}
.wb-empty-note {
  margin: 0;
  padding: var(--space-2);
  border: 1px dashed var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-stage);
  color: var(--color-muted);
}
</style>
