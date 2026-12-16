<script setup lang="ts">
import { computed } from 'vue'
import type { MiniPreviewModel } from './miniPreview'
import { pipelineIconPaths } from './pipelineIcons'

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

const curveMarker = computed(() => {
  if (props.model.kind !== 'curve' || props.model.markerPos === undefined) return undefined
  const x = 6 + props.model.markerPos * 88
  let nearestY = 74
  let bestDist = Infinity
  for (const pt of props.model.points) {
    const dist = Math.abs(pt.x - props.model.markerPos)
    if (dist < bestDist) {
      bestDist = dist
      nearestY = 74 - pt.y * 62
    }
  }
  return { x: x.toFixed(1), y: nearestY.toFixed(1) }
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
      :fill="model.colors?.[i] ?? '#255c99'" />
    <line
      v-if="model.thresholdPos !== undefined"
      :x1="(6 + model.thresholdPos * 88).toFixed(1)"
      y1="8"
      :x2="(6 + model.thresholdPos * 88).toFixed(1)"
      y2="76"
      stroke="#c2410c"
      stroke-width="1.6"
      stroke-dasharray="3 2" />
  </svg>

  <svg v-else-if="model.kind === 'curve'" class="mini-svg" data-mini-preview="curve" viewBox="0 0 100 84" aria-hidden="true">
    <line x1="6" y1="76" x2="94" y2="76" class="mini-axis" />
    <line x1="6" y1="10" x2="6" y2="76" class="mini-axis" />
    <polygon :points="curveFill" fill="rgb(37 92 153 / 16%)" />
    <polyline :points="curvePoints" fill="none" stroke="#255c99" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    <template v-if="curveMarker">
      <line :x1="curveMarker.x" y1="10" :x2="curveMarker.x" y2="76" stroke="#c2410c" stroke-width="1.4" stroke-dasharray="3 2" />
      <circle :cx="curveMarker.x" :cy="curveMarker.y" r="2.6" fill="#c2410c" stroke="#ffffff" stroke-width="0.9" />
    </template>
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

  <svg v-else-if="model.kind === 'ranked-bars'" class="mini-svg" data-mini-preview="ranked-bars" viewBox="0 0 100 84" aria-hidden="true">
    <g v-for="(item, i) in model.items.slice(0, 4)" :key="i">
      <text x="6" :y="14 + i * 17" class="mini-bar-label">{{ item.label.slice(0, 7) }}</text>
      <rect x="6" :y="16.5 + i * 17" width="88" height="4.8" rx="2.2" fill="#e2e8f0" />
      <rect
        x="6"
        :y="16.5 + i * 17"
        :width="Math.max(4, item.value * 88)"
        height="4.8"
        rx="2.2"
        :fill="item.color ?? labelColors[i % labelColors.length]" />
    </g>
    <text v-if="model.caption" x="50" y="81" text-anchor="middle" class="mini-caption">{{ model.caption }}</text>
  </svg>

  <div v-else-if="model.kind === 'status'" class="mini-status" :class="'is-' + model.tone" data-mini-preview="status" aria-hidden="true">
    <span v-if="model.icon" class="mini-status-icon" :data-icon="model.icon">
      <svg viewBox="0 0 24 24"><path :d="pipelineIconPaths[model.icon]" /></svg>
    </span>
    <span class="mini-status-title">{{ model.title }}</span>
  </div>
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
.mini-bar-label {
  font-size: 7.4px;
  font-weight: 600;
  fill: #334155;
}
.mini-caption {
  font-size: 6.8px;
  fill: #64748b;
}
.mini-status {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  width: 100%;
  height: 100%;
  padding: 4px;
  background: repeating-linear-gradient(
    -45deg,
    #f8fafc,
    #f8fafc 6px,
    #f1f5f9 6px,
    #f1f5f9 12px
  );
  color: #475569;
  text-align: center;
}
.mini-status.is-skipped {
  color: #9a5b13;
}
.mini-status-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.mini-status-icon svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.mini-status-title {
  font-size: 9px;
  font-weight: 600;
  line-height: 1.15;
}
</style>
