<script setup lang="ts">
import { computed } from 'vue'
import type { MiniPreviewModel } from './miniPreview'

const props = defineProps<{ model: MiniPreviewModel }>()

const labelColors = ['#255c99', '#198754', '#c27803', '#7b4ca0', '#0f766e', '#b45309']

const curvePoints = computed(() => {
  if (props.model.kind !== 'curve') return ''
  return props.model.points.map(p => `${(6 + p.x * 88).toFixed(1)},${(74 - p.y * 62).toFixed(1)}`).join(' ')
})

const curveFill = computed(() => {
  if (props.model.kind !== 'curve' || !props.model.points.length) return ''
  return `6,76 ${curvePoints.value} 94,76`
})

function heatColor(norm: number) {
  const alpha = (0.14 + Math.min(1, Math.abs(norm)) * 0.78).toFixed(2)
  return norm < 0 ? `rgba(107, 56, 150, ${alpha})` : `rgba(37, 92, 153, ${alpha})`
}
</script>

<template>
  <svg v-if="model.kind === 'hist'" class="mini-svg" data-mini-preview="hist" viewBox="0 0 100 84" aria-hidden="true">
    <line x1="6" y1="74" x2="94" y2="74" class="mini-axis" />
    <rect
      v-for="(h, i) in model.bars"
      :key="i"
      :x="6 + (i / model.bars.length) * 88"
      :y="74 - Math.max(2, h * 62)"
      :width="Math.max(1.6, (88 / model.bars.length) * 0.78)"
      :height="Math.max(2, h * 62)"
      rx="0.8"
      fill="#255c99" />
  </svg>

  <svg v-else-if="model.kind === 'curve'" class="mini-svg" data-mini-preview="curve" viewBox="0 0 100 84" aria-hidden="true">
    <line x1="6" y1="76" x2="94" y2="76" class="mini-axis" />
    <line x1="6" y1="10" x2="6" y2="76" class="mini-axis" />
    <polygon :points="curveFill" fill="rgb(37 92 153 / 16%)" />
    <polyline :points="curvePoints" fill="none" stroke="#255c99" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
  </svg>

  <svg v-else-if="model.kind === 'scatter'" class="mini-svg" data-mini-preview="scatter" viewBox="0 0 100 84" aria-hidden="true">
    <rect x="5" y="5" width="90" height="74" rx="4" fill="#f8fafc" stroke="#d6dee8" stroke-width="1" />
    <circle
      v-for="(pt, i) in model.points"
      :key="i"
      :cx="(6 + pt.x * 88).toFixed(1)"
      :cy="(6 + pt.y * 72).toFixed(1)"
      r="1.9"
      fill="#b44d27" />
  </svg>

  <svg v-else-if="model.kind === 'heatmap'" class="mini-svg" data-mini-preview="heatmap" viewBox="0 0 100 84" aria-hidden="true">
    <rect
      v-for="(cell, i) in model.cells"
      :key="i"
      :x="4 + (cell.c / model.cols) * 92"
      :y="4 + (cell.r / model.rows) * 76"
      :width="Math.max(1, 92 / model.cols - 0.5)"
      :height="Math.max(1, 76 / model.rows - 0.5)"
      :fill="heatColor(cell.norm)" />
  </svg>

  <svg v-else-if="model.kind === 'labels' && model.mode === 'grid'" class="mini-svg" data-mini-preview="labels" viewBox="0 0 100 84" aria-hidden="true">
    <rect
      v-for="(cell, i) in model.cells"
      :key="i"
      :x="4 + (cell.c / model.cols) * 92"
      :y="4 + (cell.r / model.rows) * 76"
      :width="Math.max(1, 92 / model.cols - 0.4)"
      :height="Math.max(1, 76 / model.rows - 0.4)"
      :fill="cell.group < 0 ? '#eef2f6' : labelColors[cell.group]" />
  </svg>

  <svg v-else-if="model.kind === 'labels'" class="mini-svg" data-mini-preview="labels" viewBox="0 0 100 84" aria-hidden="true">
    <line x1="6" y1="74" x2="94" y2="74" class="mini-axis" />
    <rect
      v-for="(h, i) in model.bars"
      :key="i"
      :x="6 + (i / model.bars.length) * 88"
      :y="74 - Math.max(2, h * 62)"
      :width="Math.max(2, (88 / model.bars.length) * 0.78)"
      :height="Math.max(2, h * 62)"
      :fill="labelColors[i % labelColors.length]" />
  </svg>
</template>

<style scoped>
.mini-svg {
  display: block;
  width: 100%;
  height: 100%;
  background: #ffffff;
}
.mini-axis {
  stroke: #9aa7b8;
  stroke-width: 1;
}
</style>
