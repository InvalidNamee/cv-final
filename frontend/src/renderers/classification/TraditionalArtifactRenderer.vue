<script setup lang="ts">
import { computed } from 'vue'
import type { TraditionalDecisionArtifact, TraditionalHistogramArtifact } from '../../operations/backend/classification'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

type Payload = TraditionalHistogramArtifact | TraditionalDecisionArtifact

const props = defineProps<DataRendererProps>()
const result = useRenderData<Payload>(props)
const hist = computed(() => result.value && 'histograms' in result.value ? result.value : undefined)
const decision = computed(() => result.value && 'decisionScores' in result.value ? result.value : undefined)
</script>

<template>
  <section v-if="result" class="wb-stack small" aria-label="传统分类特征与决策依据">
    <template v-if="hist">
      <BackendPng v-if="hist.imageBase64" :base64="hist.imageBase64" :label="hist.imageLabel ?? '特征可视化图'" />
      <div v-if="hist.keypointCount !== undefined || hist.summary" class="wb-meta-row">
        <span v-if="hist.keypointCount !== undefined" class="wb-chip wb-chip--accent">关键点 {{ hist.keypointCount }} 个</span>
        <span v-if="hist.summary" class="wb-chip wb-chip--accent">特征均值 {{ hist.summary.mean.toFixed(4) }}</span>
        <span v-if="hist.summary" class="wb-chip">L2 范数 {{ hist.summary.l2Norm.toFixed(3) }}</span>
      </div>
      <dl class="histograms">
        <div v-for="(values, name) in hist.histograms" :key="name" class="hist-card">
          <dt class="hist-title">{{ name }}</dt>
          <dd class="histogram" role="img" :aria-label="`${name}直方图，共 ${values.length} 格`">
            <span v-for="(value, i) in values" :key="i" :style="{ height: (100 * value / (Math.max(...values) || 1)) + '%' }"
              :title="`${i} · ${value.toFixed(4)}`" />
          </dd>
        </div>
      </dl>
    </template>
    <template v-if="decision">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--muted">分类范围 · Imagenette 10 类</span>
      </div>
      <div v-if="decision.decisionPath" class="wb-subblock">
        <h3 class="wb-subblock-title">决策路径</h3>
        <ol class="wb-list">
          <li v-for="(step, idx) in decision.decisionPath" :key="step.node" class="wb-list-item">
            <span class="muted">节点 {{ idx + 1 }} · {{ step.feature }}</span>
            <span>{{ step.value.toFixed(5) }} {{ step.wentLeft ? '≤' : '>' }} {{ step.threshold.toFixed(5) }}</span>
          </li>
        </ol>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table">
          <thead><tr><th>类别</th><th>决策值</th></tr></thead>
          <tbody>
            <tr v-for="score in decision.decisionScores" :key="score.classIndex">
              <th scope="row">{{ score.labelZh }} · {{ score.label }}</th>
              <td class="numeric">{{ score.value.toFixed(3) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>

<style scoped>
.histograms { margin: 0; display: grid; gap: var(--space-2); }
.hist-card {
  display: grid;
  gap: 0.35rem;
  padding: 0.45rem 0.55rem;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
}
.hist-title { font-size: 0.76rem; font-weight: 600; color: var(--color-text); }
.histogram {
  display: flex;
  align-items: end;
  gap: 1px;
  height: 3.4rem;
  padding: 0.25rem;
  margin: 0;
  border-radius: 4px;
  background: var(--color-stage);
}
.histogram span { flex: 1 1 0; min-height: 1px; border-radius: 2px 2px 0 0; background: var(--color-primary); }
</style>
