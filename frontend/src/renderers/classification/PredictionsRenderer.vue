<script setup lang="ts">
import { computed, inject } from 'vue'
import Button from 'primevue/button'
import ProgressBar from 'primevue/progressbar'
import type { ClassificationPredictions } from '../../operations/backend/classification'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'
import { classificationActions } from './context'

const props = defineProps<DataRendererProps>()
const result = useRenderData<ClassificationPredictions>(props)
const actions = inject(classificationActions, undefined)
const reference = actions?.referenceCam
const timing = { decodeMs: '解码', preprocessMs: '预处理', inferenceMs: '推理', explainMs: '解释' } as const

const activeCam = computed(() => {
  const cam = result.value?.gradCam
  return cam && 'overlayBase64' in cam ? cam : undefined
})

const camSkippedReason = computed(() => {
  const cam = result.value?.gradCam
  if (cam && 'skipped' in cam) return cam.reason
  return undefined
})
</script>

<template>
  <section v-if="result" class="wb-stack small" aria-label="Top-K 双语预测">
    <div class="wb-meta-row">
      <span class="wb-chip wb-chip--accent">{{ result.backend.toUpperCase() }} · {{ result.timingMs.totalMs.toFixed(1) }} ms</span>
      <span v-if="result.labelSpace === 'imagenette-10'" class="wb-chip wb-chip--muted">分类范围 · Imagenette 10 类</span>
    </div>
    <div class="wb-meta-row">
      <span v-for="(label, key) in timing" :key="key" class="wb-chip wb-chip--muted">
        {{ label }} {{ result.timingMs[key].toFixed(1) }} ms
      </span>
    </div>

    <p v-if="result.deviceFallback" class="wb-note">{{ result.deviceFallback }}</p>
    <ol class="predictions">
      <li v-for="entry in result.predictions" :key="entry.classIndex">
        <div class="prediction-line">
          <Button v-if="actions && result.params.includeGradCam" size="small" text
            :label="`${entry.labelZh} · ${entry.label}`"
            :aria-pressed="(result.params.targetClassIndex ?? result.predictions[0]?.classIndex) === entry.classIndex"
            @click="actions.selectTarget(entry.classIndex)" />
          <strong v-else>{{ entry.labelZh }} · {{ entry.label }}</strong>
          <span class="numeric small">{{ (entry.score * 100).toFixed(1) }}%</span>
        </div>
        <ProgressBar :value="entry.score * 100" :show-value="false" :aria-label="entry.labelZh + '的分类分数'" />
        <span class="small muted">{{ result.labelSpace === 'imagenet-1k' ? 'logit' : '决策值' }} {{ entry.logit.toFixed(3) }}</span>
      </li>
    </ol>

    <section v-if="result.gradCam !== undefined" class="wb-subblock" aria-label="Grad-CAM 归因">
      <h4 class="wb-subblock-title">Grad-CAM 类别归因（附属解释）</h4>
      <template v-if="activeCam">
        <div class="wb-meta-row">
          <span class="wb-chip wb-chip--accent">{{ activeCam.targetLabelZh }} · {{ activeCam.targetLabel }}</span>
          <code class="wb-code-pill">{{ activeCam.layerName }}</code>
        </div>
        <div class="cam-comparison">
          <BackendPng :base64="activeCam.overlayBase64" label="当前类别 Grad-CAM 叠加图" />
          <BackendPng v-if="reference && reference.targetClassIndex !== activeCam.targetClassIndex"
            :base64="reference.overlayBase64" :label="'首选类别 Grad-CAM 叠加图 · ' + reference.targetLabelZh" />
        </div>
        <BackendPng :base64="activeCam.heatmapBase64" label="Grad-CAM 热力图" />
      </template>
      <p v-else class="small muted">{{ camSkippedReason ?? '未生成 Grad-CAM 归因' }}</p>
    </section>

    <section v-if="result.decisionScores" class="wb-subblock" aria-label="10 类决策依据">
      <h4 class="wb-subblock-title">决策依据（Imagenette 10 类）</h4>
      <div v-if="result.decisionPath" class="wb-stack">
        <span class="small muted">决策树路径</span>
        <ol class="wb-list">
          <li v-for="(step, idx) in result.decisionPath" :key="step.node" class="wb-list-item">
            <span class="muted">节点 {{ idx + 1 }} · {{ step.feature }}</span>
            <span>{{ step.value.toFixed(5) }} {{ step.wentLeft ? '≤' : '>' }} {{ step.threshold.toFixed(5) }}</span>
          </li>
        </ol>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="Imagenette 10 类决策值">
          <thead><tr><th>类别</th><th>决策值</th></tr></thead>
          <tbody>
            <tr v-for="score in result.decisionScores" :key="score.classIndex">
              <th scope="row">{{ score.labelZh }} · {{ score.label }}</th>
              <td class="numeric">{{ score.value.toFixed(3) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>

<style scoped>
.predictions { list-style: none; padding: 0; margin: 0; display: grid; gap: var(--space-2); }
.predictions li { border-top: 1px solid var(--color-line); padding-block: var(--space-1); }
.predictions :deep(.p-progressbar) { height: .36rem; margin-block: .35rem; }
.prediction-line { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.prediction-line :deep(.p-button) { padding: .25rem .3rem; text-align: left; }
.prediction-line :deep([aria-pressed="true"]) { background: var(--wb-active-soft); }
.cam-comparison { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: var(--space-2); }
</style>
