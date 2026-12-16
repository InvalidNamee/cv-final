<script setup lang="ts">
import type { DetectionOutputPayload } from '../operations/backend/detection'
import BackendPng from '../renderers/shared/BackendPng.vue'
import { detectionModels } from '../stores/detectionComparison'
import { useModelComparison, type ComparisonProps } from './useModelComparison'

const props = defineProps<ComparisonProps>()
const { cards, present, missing } = useModelComparison<DetectionOutputPayload>(props, {
  models: detectionModels, category: 'object-detection', outputId: 'detections', schema: 'detection-output',
})

function paramText({ params }: DetectionOutputPayload) {
  return [
    `分数阈值 ${params.scoreThreshold}`,
    `IoU ${params.nmsThreshold}`,
    `最大检测数 ${params.maxDetections}`,
  ]
}
</script>

<template>
  <section class="detection-compare panel" aria-label="同图双模型对照">
    <header class="compare-head">
      <h2 class="section-title">同图双模型对照</h2>
      <p class="small muted">比较同一素材上两阶段与单阶段检测的框、数量、参数、设备与耗时。</p>
    </header>

    <p v-if="!present" class="small muted">分别运行 Faster R-CNN 与 YOLOv8n 后，在此对照同一素材的检测结果。</p>
    <p v-else-if="missing" class="small muted">
      当前素材已运行 {{ present.name }}；运行 {{ missing.name }} 后即可对照。
    </p>

    <div v-else class="compare-grid">
      <article v-for="card in cards" :key="card.id" class="compare-card" :aria-label="card.name + ' 对照结果'">
        <header class="card-head">
          <h3 class="card-title">{{ card.name }}</h3>
          <div class="wb-meta-row">
            <span class="wb-chip wb-chip--accent">{{ card.result!.backend.toUpperCase() }} · 推理 {{ card.result!.timingMs.inferenceMs.toFixed(1) }} ms</span>
            <span class="wb-chip">总耗时 {{ card.result!.timingMs.totalMs.toFixed(1) }} ms</span>
            <span class="wb-chip">检测 {{ card.result!.detectionCount }} 个</span>
          </div>
        </header>
        <div class="wb-meta-row">
          <span v-for="text in paramText(card.result!)" :key="text" class="wb-chip wb-chip--muted">{{ text }}</span>
        </div>
        <p v-if="card.result!.deviceFallback" class="small muted">{{ card.result!.deviceFallback }}</p>
        <BackendPng :base64="card.result!.overlay?.imageBase64 ?? ''" :label="card.name + ' 检测框叠加图'" />
        <p v-if="card.result!.empty" class="small muted" role="status">未检出目标。{{ card.result!.message ?? '' }}</p>
        <div v-else class="wb-table-wrap">
          <table class="wb-table" :aria-label="card.name + ' 检测框明细'">
            <thead><tr><th>类别</th><th>置信度</th><th>框</th></tr></thead>
            <tbody>
              <tr v-for="(entry, index) in card.result!.detections" :key="index">
                <th scope="row">{{ entry.labelZh }} · {{ entry.label }}</th>
                <td>{{ (entry.score * 100).toFixed(1) }}%</td>
                <td class="numeric">{{ entry.box.map(value => Math.round(value)).join(', ') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.detection-compare { display: grid; gap: var(--space-3); padding: var(--space-3); min-width: 0; }
.compare-head { display: grid; gap: var(--space-1); }
.compare-head p { margin: 0; }
.compare-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: var(--space-3); }
.compare-card {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
  min-width: 0;
}
.card-head { display: grid; gap: var(--space-1); }
.card-title { font-size: var(--text-body); font-weight: 650; }
.compare-card :deep(img) { max-height: 16rem; object-fit: contain; }
</style>
