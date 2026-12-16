<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Slider from 'primevue/slider'
import type { SegmentationOutput } from '../../operations/backend/segmentation'
import { pngUrl } from '../../api/local'
import ThresholdProbe from './ThresholdProbe.vue'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

const props = defineProps<DataRendererProps>()
const result = useRenderData<SegmentationOutput>(props)
const selectedClass = ref<number | null>(null)
const opacity = ref(55)

const paramLabels: Record<string, string> = {
  mode: '模式', threshold: '阈值', blockSize: '窗口', offsetC: '偏移',
  kernelSize: '核大小', dilateIterations: '膨胀次数', seedRatio: '种子比例', clusters: '簇数',
}
const timing = computed(() => {
  const value = result.value?.timingMs
  return value ? `总耗时 ${value.totalMs.toFixed(1)} ms · 推理 ${value.inferenceMs.toFixed(1)} ms` : ''
})
const semantic = computed(() => result.value?.kind === 'semantic' ? result.value : undefined)
const activeMask = computed(() => {
  const data = semantic.value
  if (!data) return undefined
  if (selectedClass.value === null) return data.fullMaskBase64
  return data.classMasks[String(selectedClass.value)]
})
const selectedName = computed(() => {
  if (selectedClass.value === null) return undefined
  return semantic.value?.classes.find(item => item.index === selectedClass.value)?.labelZh
})

function toggleClass(index: number) {
  selectedClass.value = selectedClass.value === index ? null : index
}
function colorOf(rgb: number[]) {
  return `rgb(${rgb.join(', ')})`
}
</script>

<template>
  <section v-if="result" class="wb-stack small" :aria-label="result.kind === 'semantic' ? '语义分割结果' : '分割结果'">
    <div class="wb-meta-row">
      <span class="wb-chip wb-chip--accent">{{ result.backend.toUpperCase() }} · {{ result.timingMs.totalMs.toFixed(1) }} ms</span>
      <span v-for="(value, key) in result.params" :key="key" class="wb-chip wb-chip--muted">
        {{ paramLabels[key] ?? key }} {{ value }}
      </span>
      <span v-if="result.kind === 'semantic'" class="wb-chip">前景 {{ (result.foregroundShare * 100).toFixed(1) }}%</span>
      <span v-else-if="result.kind === 'binary'" class="wb-chip">前景 {{ (result.foregroundShare * 100).toFixed(1) }}%</span>
      <span v-else-if="result.kind === 'regions'" class="wb-chip">{{ result.regionCount }} 个区域</span>
      <span v-else-if="result.kind === 'clusters'" class="wb-chip">{{ result.centers.length }} 个颜色簇</span>
    </div>
    <p v-if="result.deviceFallback" class="wb-note">{{ result.deviceFallback }}</p>
    <p v-if="result.allBackground" class="wb-empty-note" role="status">未分出前景：{{ result.message ?? '全图被判为背景。' }}</p>

    <template v-if="result.kind === 'binary'">
      <div class="seg-figures">
        <ThresholdProbe v-if="result.probeSource?.pixelDataBase64" :source="result.probeSource" :preview="result.maskBase64" label="二值掩码" />
        <BackendPng v-else :base64="result.maskBase64" label="二值掩码" />
        <BackendPng :base64="result.overlayBase64" label="原图叠加" />
      </div>
      <div class="wb-meta-row">
        <span class="wb-chip">背景 {{ (result.backgroundShare * 100).toFixed(1) }}%</span>
        <span class="wb-chip wb-chip--muted">{{ timing }}</span>
      </div>
      <div v-if="result.probes?.length" class="wb-table-wrap">
        <table class="wb-table" aria-label="像素阈值对照">
          <thead><tr><th>坐标</th><th>灰度</th><th>阈值</th><th>判定</th></tr></thead>
          <tbody>
            <tr v-for="point in result.probes" :key="`${point.x}-${point.y}`">
              <th scope="row">({{ point.x }}, {{ point.y }})</th>
              <td class="numeric">{{ point.gray }}</td>
              <td class="numeric">{{ point.threshold }}</td>
              <td>{{ point.foreground ? '前景' : '背景' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="result.kind === 'clusters'">
      <div class="seg-figures">
        <BackendPng :base64="result.pseudocolorBase64" label="颜色簇伪彩图" />
        <BackendPng :base64="result.regionImageBase64" label="颜色区域图" />
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="颜色簇中心与像素数">
          <thead><tr><th>编号</th><th>伪彩</th><th>中心色</th><th>像素数</th><th>占比</th></tr></thead>
          <tbody>
            <tr v-for="center in result.centers" :key="center.index">
              <th scope="row">{{ center.index }}</th>
              <td><span class="swatch" :style="{ background: colorOf(center.displayColor) }" :aria-label="`簇 ${center.index} 伪彩`" /></td>
              <td><span class="swatch" :style="{ background: colorOf(center.color) }" :aria-label="`簇 ${center.index} 中心色`" /> RGB {{ center.color.join(', ') }}</td>
              <td class="numeric">{{ center.pixelCount }}</td>
              <td class="numeric">{{ (center.share * 100).toFixed(1) }}%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="small muted">区域编号与中心色板一一对应；相同颜色的簇可能由多个不连通区域组成。</p>
    </template>

    <template v-else-if="result.kind === 'regions'">
      <div class="seg-figures">
        <BackendPng :base64="result.boundaryOverlayBase64" label="分水岭边界叠加" />
        <BackendPng :base64="result.regionImageBase64" label="分水岭最终区域图" />
      </div>
      <div class="wb-meta-row">
        <span class="wb-chip">边界像素 {{ result.boundaryPixels }}</span>
        <span class="wb-chip wb-chip--muted">{{ timing }}</span>
      </div>
    </template>

    <template v-else>
      <div class="mask-stack">
        <img :src="pngUrl(result.originalPreviewBase64)" alt="原图预览" />
        <img v-if="activeMask" :src="pngUrl(activeMask)" :style="{ opacity: opacity / 100 }"
          :alt="selectedName ? `${selectedName}类别掩码叠加` : '语义掩码叠加'" />
      </div>
      <div class="opacity-row">
        <span class="small field-label">叠加透明度</span>
        <Slider v-model="opacity" :min="0" :max="100" :step="5" aria-label="叠加透明度" class="opacity-slider" />
        <span class="numeric small">{{ opacity }}%</span>
      </div>
      <div class="wb-meta-row">
        <Button v-if="selectedClass !== null" size="small" text label="清除类别筛选" @click="selectedClass = null" />
        <span v-if="selectedName" class="wb-chip wb-chip--accent">高亮：{{ selectedName }}</span>
        <span class="wb-chip wb-chip--muted">占比合计 100%（含背景）</span>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="类别占比">
          <thead><tr><th>类别</th><th>颜色</th><th>像素数</th><th>占比</th></tr></thead>
          <tbody>
            <tr v-for="item in result.classes" :key="item.index" class="class-row"
              :class="{ selected: selectedClass === item.index }" role="button" tabindex="0"
              :aria-pressed="selectedClass === item.index"
              @click="toggleClass(item.index)" @keydown.enter="toggleClass(item.index)">
              <th scope="row">{{ item.labelZh }} · {{ item.label }}</th>
              <td><span class="swatch" :style="{ background: colorOf(item.color) }" :aria-label="`${item.labelZh}颜色`" /></td>
              <td class="numeric">{{ item.pixelCount }}</td>
              <td class="numeric">{{ (item.share * 100).toFixed(2) }}%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <BackendPng :base64="result.edgesBase64" label="语义边界" />
    </template>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>

<style scoped>
.seg-figures {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: var(--space-2);
}
.seg-figures :deep(img) { max-height: 18rem; object-fit: contain; }
.mask-stack { position: relative; display: block; line-height: 0; border-radius: var(--radius-sm); overflow: hidden; background: var(--color-stage); }
.mask-stack img { position: relative; display: block; width: 100%; height: auto; object-fit: contain; }
.mask-stack img:first-child { position: relative; }
.mask-stack img + img { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.opacity-row { display: flex; align-items: center; gap: var(--space-2); }
.opacity-row .opacity-slider { flex: 1 1 auto; }
.swatch { display: inline-block; width: 1rem; height: 1rem; border-radius: 3px; border: 1px solid var(--color-line); vertical-align: middle; }
.class-row { cursor: pointer; }
.class-row:hover { background: var(--color-stage); }
.class-row.selected { background: var(--wb-active-soft); }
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
