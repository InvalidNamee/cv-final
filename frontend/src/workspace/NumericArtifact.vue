<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DataStore } from '../core/data/store'
import type { DataRef } from '../core/schema/data'
import type { RendererConfig } from '../core/schema/presentation'
import { useArtifactSelection } from './artifactSelection'
import { center, numberText, pointList, valueAt, windowValues } from './artifactValues'
import { useArtifactMatrices } from './useArtifactMatrices'
import ImageRenderer from './ImageRenderer.vue'

const props = defineProps<{
  label: string
  config: RendererConfig
  bindings: Readonly<Record<string, DataRef | undefined>>
  store: DataStore
  compact?: boolean
  ready?: boolean
  empty?: string
  provenance?: string
  parameters?: Readonly<Record<string, unknown>>
}>()
const selection = useArtifactSelection()
const values = useArtifactMatrices(() => props.compact ? {} : Object.fromEntries(
  Object.entries(props.bindings).filter(([name]) => name !== 'beforeImage' && name !== 'afterImage')), props.store)
const mode = computed(() => props.config.rendererId)
const data = computed(() => values.value.data)
const options = computed(() => props.config.options ?? {})
const series = computed(() => data.value
  && ['histogram', 'gray-curve', 'gray-table', 'gray-match', 'bow-histogram'].includes(mode.value)
  ? Array.from(data.value.values) : [])
const before = computed(() => mode.value === 'histogram' && values.value.before ? Array.from(values.value.before.values) : [])
const position = computed(() => data.value ? center(data.value, selection.pixel) : undefined)
const pixels = computed(() => data.value && position.value && mode.value === 'pixel-grid'
  ? windowValues(data.value, position.value, 5) : [])
const points = computed(() => mode.value === 'keypoints' ? pointList(data.value) : [])
const oldPoints = computed(() => mode.value === 'keypoints' ? pointList(values.value.before) : [])
const oldPointKeys = computed(() => new Set(points.value.map(point => point.x + ':' + point.y)))
const firstRow = ref(0)
const firstColumn = ref(0)
const rowLimit = 16
const columnLimit = 32
const tabular = computed(() => mode.value === 'heatmap' || mode.value === 'data-table')
watch(data, () => { firstRow.value = 0; firstColumn.value = 0 })
const windowStart = computed(() => ({
  row: Math.max(0, Math.min((data.value?.rows ?? 1) - 1, Math.trunc(firstRow.value) || 0)),
  column: Math.max(0, Math.min((data.value?.cols ?? 1) - 1, Math.trunc(firstColumn.value) || 0)),
}))
const matrixRows = computed(() => data.value && tabular.value
  ? Array.from({ length: Math.min(rowLimit, data.value.rows - windowStart.value.row) }, (_, y) =>
    Array.from({ length: Math.min(columnLimit, data.value!.cols - windowStart.value.column) }, (_, x) =>
      valueAt(data.value!, x + windowStart.value.column, y + windowStart.value.row))) : [])
const maxWeight = computed(() => matrixRows.value.reduce((maximum, row) =>
  row.reduce((maximum, value) => Math.max(maximum, Math.abs(value)), maximum), 1e-8))
const schema = computed(() => props.bindings.data ? props.store.read(props.bindings.data).schema : undefined)
const columnNames = computed(() => {
  if (Array.isArray(options.value.columns)) return options.value.columns.map(String)
  switch (schema.value?.layout) {
    case 'xy': return ['X', 'Y']
    case 'xy-size-angle': return ['X', 'Y', '尺寸', '方向 °']
    case 'components': return ['左边界', '上边界', '宽', '高', '面积']
    case 'visual-word-assignments': return ['视觉词编号']
    case 'cluster-labels': return ['聚类编号']
    case 'min-max': return ['最小值', '最大值']
    default: return []
  }
})
const gaussianStats = computed(() => {
  const image = data.value
  if (!options.value.gaussian || !image) return
  let sum = 0
  for (let i = 0; i < image.values.length; i++) sum += image.values[i]
  return { sum, center: valueAt(image, image.cols >> 1, image.rows >> 1) }
})
const width = 400
const top = 14
const bottom = 156
const left = 32
const right = 386
const scaleX = (index: number, size = 256) => left + index / Math.max(1, size - 1) * (right - left)
const maxY = computed(() => Math.max(1, ...series.value, ...before.value))
const scaleY = (value: number, scale = maxY.value) => bottom - value / scale * (bottom - top)
const rowSeries = computed(() => data.value && position.value && mode.value === 'pixel-row'
  ? Array.from({ length: data.value.cols }, (_, x) => valueAt(data.value!, x, position.value!.y)) : [])
const rowBounds = computed(() => ({
  min: Math.min(0, ...rowSeries.value), max: Math.max(1, ...rowSeries.value),
}))
const rowY = (value: number) => scaleY(value - rowBounds.value.min, rowBounds.value.max - rowBounds.value.min)
const rowPath = computed(() => rowSeries.value.map((value, i) =>
  (i ? 'L' : 'M') + scaleX(i, rowSeries.value.length) + ',' + rowY(value)).join(' '))
const curvePath = computed(() => series.value.map((value, i) => {
  const coordinate = scaleX(i) + ',' + scaleY(value)
  return i === 0 ? 'M' + coordinate : options.value.step ? 'H' + scaleX(i) + 'V' + scaleY(value) : 'L' + coordinate
}).join(' '))
const matchGray = computed(() => selection.outputGray ?? series.value[selection.gray])
const matching = computed(() => mode.value === 'gray-match' || mode.value === 'gray-table' && !!values.value.scaled
  ? series.value.flatMap((value, index) => value === matchGray.value ? [index] : []) : [])
const activeBar = computed(() => before.value.length ? selection.outputGray ?? selection.gray : selection.gray)
const ratio = computed(() => values.value.ratio?.values[selection.gray])
const firstRatio = computed(() => values.value.ratio && Array.from(values.value.ratio.values).find(value => value > 0))
const pixelMapping = computed(() => {
  const { input, output } = values.value
  if (!input || !output) return
  const point = center(input, selection.pixel)
  return { ...point, input: valueAt(input, point.x, point.y), output: valueAt(output, point.x, point.y) }
})
function chooseGray(value: number) {
  selection.gray = Math.max(0, Math.min(255, Math.round(value)))
  selection.outputGray = undefined
}
function chooseOutput(value: number) {
  const gray = Math.max(0, Math.min(255, Math.round(value)))
  selection.outputGray = gray
  const index = series.value.indexOf(gray)
  if (index >= 0) selection.gray = index
}
function selectGraph(event: MouseEvent, size = 256, axis: 'x' | 'y' = 'x') {
  const rect = (event.currentTarget as SVGElement).getBoundingClientRect()
  const x = (event.clientX - rect.left) * width / rect.width
  const y = (event.clientY - rect.top) * 182 / rect.height
  if (mode.value === 'gray-match') {
    const gray = Math.round((bottom - y) / (bottom - top) * 255)
    if (gray < 0 || gray > 255) return
    if (x > width / 2) chooseOutput(gray)
    else chooseGray(gray)
  } else {
    const index = Math.max(0, Math.min(size - 1, Math.round((x - left) / (right - left) * (size - 1))))
    if (axis === 'x' && mode.value === 'pixel-row' && position.value) selection.pixel = { x: index, y: position.value.y }
    else chooseGray(index)
  }
}
function selectPixelCoordinate(axis: 'x' | 'y', event: Event) {
  const input = event.target as HTMLInputElement
  if (input.value !== '' && data.value && position.value) {
    selection.pixel = center(data.value, { ...position.value, [axis]: input.valueAsNumber })
  }
}
const table = ref<HTMLDivElement>()
watch(() => selection.gray, gray => {
  const row = table.value?.querySelector<HTMLElement>('[data-gray="' + gray + '"]')
  if (row && table.value) table.value.scrollTop = row.offsetTop - 35
}, { flush: 'post' })
</script>

<template>
  <figure class="numeric-artifact">
    <figcaption>{{ label }} <small v-if="provenance && !compact">{{ provenance }}</small></figcaption>
    <p v-if="compact" class="small muted">{{ ready ? '数据已就绪' : '待运行' }}</p>
    <p v-else-if="!data" class="small muted">{{ empty || '运行后查看' }}</p>
    <p v-else-if="data.rows === 0" class="small muted">有效空结果（0 行）</p>
    <template v-else-if="matrixRows.length">
      <p class="small muted">{{ data.rows }} 行 × {{ data.cols }} 列</p>
      <div v-if="data.rows > rowLimit || data.cols > columnLimit" class="coordinates">
        <label v-if="data.rows > rowLimit">起始行 <input v-model.number="firstRow" type="number" min="0" :max="data.rows - 1"></label>
        <label v-if="data.cols > columnLimit">起始列 <input v-model.number="firstColumn" type="number" min="0" :max="data.cols - 1"></label>
        <span>行 {{ windowStart.row }}–{{ windowStart.row + matrixRows.length - 1 }} · 列 {{ windowStart.column }}–{{ windowStart.column + matrixRows[0].length - 1 }}</span>
      </div>
      <div class="matrix-window">
        <table class="matrix" :aria-label="label">
          <thead><tr><th scope="col">{{ schema?.layout === 'visual-word-assignments' ? '描述子' : '行' }}</th>
            <th v-for="(_, x) in matrixRows[0]" :key="x" scope="col">{{ columnNames[x + windowStart.column] ?? (x + windowStart.column) }}</th>
          </tr></thead>
          <tbody><tr v-for="(row, y) in matrixRows" :key="y">
            <th scope="row">{{ y + windowStart.row }}</th>
            <td v-for="(value, x) in row" :key="x"
              :title="'行 ' + (y + windowStart.row) + '，列 ' + (x + windowStart.column) + '：' + value"
              :style="mode === 'heatmap' ? { background: value < 0 ? 'rgba(126,79,163,' + Math.abs(value) / maxWeight * .55 + ')'
                : 'rgba(203,111,55,' + value / maxWeight * .55 + ')' } : undefined">{{ numberText(value) }}</td>
          </tr></tbody>
        </table>
      </div>
      <p v-if="mode === 'heatmap'" class="small muted">紫色为负值，暖色为正值。色深按当前窗口绝对值缩放，单元格保留实际数值。</p>
      <p v-if="gaussianStats" class="small">
        中心权重 {{ numberText(gaussianStats.center) }} · 权重和
        {{ numberText(gaussianStats.sum) }}。以中心权重为 1 时，各格的相对权重等于该格除以中心权重。
      </p>
    </template>
    <template v-else-if="mode === 'pixel-grid' || mode === 'pixel-row'">
      <div v-if="position" class="coordinates">
        <label>X <input type="number" min="0" :max="data.cols - 1" :value="position.x" @change="selectPixelCoordinate('x', $event)"></label>
        <label>Y <input type="number" min="0" :max="data.rows - 1" :value="position.y" @change="selectPixelCoordinate('y', $event)"></label>
        <span>当前值 {{ Array.from({ length: data.channels }, (_, ch) => numberText(valueAt(data!, position!.x, position!.y, ch))).join(' / ') }}</span>
      </div>
      <p v-if="data.channels > 1" class="small">当前值按 R、G、B<span v-if="data.channels === 4">、A</span> 排列。局部视图显示 R 通道。</p>
      <table v-if="pixels.length" class="matrix" aria-label="局部像素栅格"><tbody>
        <tr v-for="(row, y) in pixels" :key="y">
          <td v-for="(item, x) in row" :key="x" :class="{ current: y === 2 && x === 2 }">
            <button type="button" :title="'(' + item.x + ', ' + item.y + ')'" @click="selection.pixel = { x: item.x, y: item.y }">
              {{ numberText(item.value) }}
            </button>
          </td>
        </tr>
      </tbody></table>
      <svg v-else-if="position" viewBox="0 0 400 182" role="img" aria-label="行像素曲线"
        preserveAspectRatio="none" @click="selectGraph($event, data.cols)">
        <path :d="rowPath" fill="none" stroke="currentColor" />
        <path :d="'M' + left + ',' + top + 'V' + bottom + 'H' + right" class="axis" />
        <circle :cx="scaleX(position.x, data.cols)" :cy="rowY(rowSeries[position.x])" r="4" fill="#a5472e" />
        <text x="2" y="24">{{ numberText(rowBounds.max) }}</text><text x="2" y="156">{{ numberText(rowBounds.min) }}</text>
        <text x="320" y="176">X · 第 {{ position.y }} 行</text>
      </svg>
    </template>
    <template v-else-if="mode === 'keypoints' && values.input">
      <p>保留 {{ points.length }} 点<span v-if="bindings.before"> · 抑制前 {{ oldPoints.length }} 点</span></p>
      <svg :viewBox="'0 0 ' + values.input.cols + ' ' + values.input.rows" role="img" aria-label="实际候选点位置">
        <circle v-for="point in oldPoints.filter(item => !oldPointKeys.has(item.x + ':' + item.y))" :key="'old-' + point.x + ':' + point.y"
          :cx="point.x" :cy="point.y" r="2" fill="#9c9488" @click="selection.pixel = point"><title>已抑制 ({{ point.x }}, {{ point.y }})</title></circle>
        <circle v-for="point in points" :key="point.x + ':' + point.y" :cx="point.x" :cy="point.y" r="2"
          fill="#a5472e" @click="selection.pixel = point"><title>候选 ({{ point.x }}, {{ point.y }})</title></circle>
        <circle v-if="selection.pixel" :cx="selection.pixel.x" :cy="selection.pixel.y" r="4" fill="none" stroke="currentColor" />
      </svg>
      <p v-if="selection.pixel" class="small">当前坐标 ({{ selection.pixel.x }}, {{ selection.pixel.y }})</p>
    </template>
    <template v-else-if="mode === 'bow-histogram' && series.length">
      <p>视觉词 {{ series.length }} 个 · 描述子总数
        {{ series.reduce((total, value) => total + value, 0) }}</p>
      <svg viewBox="0 0 400 182" role="img" aria-label="词袋直方图">
        <path :d="'M' + left + ',' + top + 'V' + bottom + 'H' + right" class="axis" />
        <rect v-for="(value, i) in series" :key="i" :x="scaleX(i, series.length) - 3"
          :y="scaleY(value)" :width="Math.max(2, (right - left) / Math.max(1, series.length) - 4)"
          :height="bottom - scaleY(value)" fill="#2e7066" />
        <text x="2" y="23">{{ numberText(maxY) }}</text><text x="2" y="156">0</text>
        <text x="28" y="176">词 0</text><text x="350" y="176">词 {{ series.length - 1 }}</text>
      </svg>
    </template>
    <template v-else-if="series.length">
      <div class="coordinates">
        <label>输入灰度 <input type="number" min="0" max="255" :value="selection.gray"
          @change="chooseGray(($event.target as HTMLInputElement).valueAsNumber || 0)"></label>
        <span>级 {{ selection.gray }} · {{ numberText(series[selection.gray]) }}</span>
      </div>
      <template v-if="mode === 'gray-table'">
        <p v-if="options.prefix && values.frequency" class="small">
          0–{{ selection.gray }} 级，非零频数
          {{ Array.from(values.frequency.values).slice(0, selection.gray + 1).flatMap((value, i) => value ? [i + ':' + value] : []).join(' + ') || '0' }}
          <span v-if="values.count"> · 累计 {{ values.count.values[selection.gray] }} / {{ values.count.values[255] }}</span>
        </p>
        <p v-if="ratio !== undefined" class="small">
          累计比例 {{ numberText(ratio) }} · 首个非零值 {{ numberText(firstRatio) }} ·
          {{ firstRatio === 1 ? '常量图采用恒等映射' : '归一化差值 ' + numberText((ratio - firstRatio!) / (1 - firstRatio!)) }}
        </p>
        <div ref="table" class="value-table">
          <table :aria-label="label"><thead><tr>
            <th>灰度</th><th v-if="values.frequency">原频数</th><th v-if="values.scaled">浮点映射</th>
            <th>{{ options.column ?? '值' }}</th>
          </tr></thead><tbody>
            <tr v-for="(value, i) in series" :key="i" :data-gray="i"
              :class="{ current: i === selection.gray, prefix: options.prefix && i <= selection.gray || matching.includes(i) }">
              <th><button type="button" @click="chooseGray(i)">{{ i }}</button></th>
              <td v-if="values.frequency">{{ values.frequency.values[i] }}</td>
              <td v-if="values.scaled">{{ numberText(values.scaled.values[i]) }}</td>
              <td>{{ numberText(value) }}</td>
            </tr>
          </tbody></table>
        </div>
      </template>
      <template v-else-if="mode === 'gray-match'">
        <div class="coordinates">
          <label>输出灰度 <input type="number" min="0" max="255" :value="matchGray"
            @change="chooseOutput(($event.target as HTMLInputElement).valueAsNumber || 0)"></label>
          <span>{{ selection.gray }} → {{ series[selection.gray] }} · {{ matching.length }} 个输入级映射到 {{ matchGray }}</span>
        </div>
        <svg viewBox="0 0 400 182" role="img" aria-label="输入灰度与量化输出匹配图" preserveAspectRatio="none" @click="selectGraph">
          <path :d="'M' + left + ',' + top + 'V' + bottom + 'M' + right + ',' + top + 'V' + bottom" class="axis" />
          <line v-for="(value, i) in series" :key="i" :x1="left" :y1="scaleY(i, 255)"
            :x2="right" :y2="scaleY(value, 255)" stroke="#8d786c" opacity=".14" />
          <line v-for="i in matching" :key="'match-' + i" :x1="left" :y1="scaleY(i, 255)"
            :x2="right" :y2="scaleY(series[i], 255)" stroke="#a5472e" opacity=".5" />
          <line :x1="left" :y1="scaleY(selection.gray, 255)" :x2="right" :y2="scaleY(series[selection.gray], 255)"
            stroke="#a5472e" stroke-width="2" />
          <text x="2" y="22">255</text><text x="2" y="156">0</text>
          <text x="32" y="176">输入</text><text x="348" y="176">输出</text>
        </svg>
        <p v-if="matching.length" class="small">对应输入级 {{ matching.join('、') }}</p>
        <p v-if="pixelMapping" class="small">
          像素 ({{ pixelMapping.x }}, {{ pixelMapping.y }}) · {{ pixelMapping.input }} → {{ pixelMapping.output }}
          <button type="button" @click="chooseGray(pixelMapping.input)">查看该像素的表项</button>
        </p>
      </template>
      <svg v-else viewBox="0 0 400 182" role="img" :aria-label="label" preserveAspectRatio="none" @click="selectGraph">
        <path :d="'M' + left + ',' + top + 'V' + bottom + 'H' + right" class="axis" />
        <rect v-if="options.prefix" :x="left" :y="top" :width="scaleX(selection.gray) - left" :height="bottom - top" fill="#f5e3d6" />
        <template v-if="mode === 'histogram'">
          <line v-for="(value, i) in before" :key="'before-' + i" :x1="scaleX(i)" :x2="scaleX(i)" :y1="bottom" :y2="scaleY(value)" stroke="#9b8b7d" />
          <line v-for="(value, i) in series" :key="i" :x1="scaleX(i)" :x2="scaleX(i)" :y1="bottom" :y2="scaleY(value)"
            :stroke="i === activeBar ? '#9e3e25' : '#2e7066'" :stroke-width="i === activeBar ? 3 : 1" />
        </template>
        <path v-else :d="curvePath" fill="none" stroke="#2e7066" stroke-width="2" />
        <path :d="'M' + scaleX(activeBar) + ',' + top + 'V' + bottom" stroke="#a5472e" stroke-dasharray="3 3" />
        <text x="2" y="23">{{ numberText(maxY) }}</text><text x="2" y="156">0</text>
        <text x="28" y="176">0</text><text x="362" y="176">255</text>
      </svg>
      <template v-if="before.length">
        <p class="small">灰色为均衡前，绿色为均衡后。当前级 {{ activeBar }} 的频数 {{ before[activeBar] }} → {{ series[activeBar] }}。</p>
        <div v-if="bindings.beforeImage && bindings.afterImage" class="image-pair">
          <ImageRenderer label="均衡前灰度图" :config="config" :bindings="{ image: bindings.beforeImage }" :store="store" />
          <ImageRenderer label="均衡后灰度图" :config="config" :bindings="{ image: bindings.afterImage }" :store="store" />
        </div>
      </template>
    </template>
  </figure>
</template>

<style scoped>
.numeric-artifact { display: grid; gap: .5rem; margin: 0; min-width: 0; }
figcaption { font-weight: 600; }
figcaption small { font-weight: 400; margin-inline-start: .4rem; }
svg { display: block; width: 100%; max-height: 13rem; color: var(--color-text); background: var(--color-stage); }
svg text { font-size: 10px; }
.axis { fill: none; stroke: #82766d; }
.coordinates { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; font-size: .875rem; }
input { width: 4.5rem; }
table { border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: .8rem; }
th, td { padding: .2rem .35rem; border: 1px solid var(--color-border, #d9cfc0); text-align: right; }
.value-table { position: relative; overflow: auto; max-height: 13rem; }
.matrix-window { overflow: auto; max-height: 24rem; }
.value-table table { width: 100%; }
.current { background: #f4cfb5; }
.prefix:not(.current) { background: #f8eee3; }
.image-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; }
</style>
