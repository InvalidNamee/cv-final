<script setup lang="ts">
import type { SemanticOutputView } from '../operations/backend/segmentation'
import BackendPng from '../renderers/shared/BackendPng.vue'
import { segmentationModels } from '../stores/segmentationComparison'
import { useModelComparison, type ComparisonProps } from './useModelComparison'

const props = defineProps<ComparisonProps>()
const { cards, present, missing } = useModelComparison<SemanticOutputView>(props, {
  models: segmentationModels, category: 'image-segmentation', outputId: 'semantic-result', schema: 'segmentation-output',
})

function foregroundClasses(result: SemanticOutputView) {
  return result.classes.filter(item => item.index !== 0 && item.share > 0).slice(0, 4)
}
</script>

<template>
  <section class="segmentation-compare panel" aria-label="同图双模型对照">
    <header class="compare-head">
      <h2 class="section-title">同图双模型对照</h2>
      <p class="small muted">比较同一素材上两种语义分割模型的掩码边界、前景占比、设备与耗时。</p>
    </header>

    <p v-if="!present" class="small muted">分别运行 DeepLabV3 与 LRASPP 后，在此对照同一素材的语义分割结果。</p>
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
            <span class="wb-chip">前景 {{ (card.result!.foregroundShare * 100).toFixed(1) }}%</span>
            <span class="wb-chip wb-chip--muted">固定设置</span>
          </div>
        </header>
        <p v-if="card.result!.deviceFallback" class="small muted">{{ card.result!.deviceFallback }}</p>
        <BackendPng :base64="card.result!.edgesBase64" :label="card.name + ' 掩码边界'" />
        <p v-if="card.result!.allBackground" class="small muted" role="status">未分出前景：{{ card.result!.message }}</p>
        <ul v-else class="class-list">
          <li v-for="item in foregroundClasses(card.result!)" :key="item.index">
            <span class="swatch" :style="{ background: `rgb(${item.color.join(', ')})` }" />
            <span>{{ item.labelZh }} · {{ item.label }}</span>
            <span class="numeric small muted">{{ (item.share * 100).toFixed(1) }}%</span>
          </li>
        </ul>
      </article>
    </div>
  </section>
</template>

<style scoped>
.segmentation-compare { display: grid; gap: var(--space-3); padding: var(--space-3); min-width: 0; }
.compare-head { display: grid; gap: var(--space-1); }
.compare-head p { margin: 0; }
.compare-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--space-3); }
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
.compare-card :deep(img) { max-height: 18rem; object-fit: contain; }
.class-list { margin: 0; padding: 0; list-style: none; display: grid; gap: 0.3rem; }
.class-list li { display: flex; align-items: center; gap: var(--space-2); }
.class-list .numeric { margin-left: auto; }
.swatch { display: inline-block; width: 0.9rem; height: 0.9rem; border-radius: 3px; border: 1px solid var(--color-line); }
</style>
