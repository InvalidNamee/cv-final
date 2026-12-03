<script setup lang="ts">
import { computed, onBeforeUnmount, watchEffect } from 'vue'
import type { DataStore } from '../core/data/store'
import type { DataRef } from '../core/schema/data'
import type { RendererConfig } from '../core/schema/presentation'
import { useArtifactSelection } from './artifactSelection'
import { center, fastRing, numberText, pointList, valueAt, windowValues, type NumericMatrix } from './artifactValues'
import { useArtifactMatrices } from './useArtifactMatrices'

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
const values = useArtifactMatrices(() => props.compact ? {} : props.bindings, props.store)
const mode = computed(() => props.config.rendererId === 'point-trace' ? String(props.config.options?.kind) : props.config.rendererId)
const base = computed(() => values.value.input ?? values.value.gray ?? values.value.gx ?? values.value.squared ?? values.value.classes)
const point = computed(() => base.value ? center(base.value, selection.pixel) : undefined)
const weights = computed<NumericMatrix | undefined>(() => {
  if (values.value.kernel) return values.value.kernel
  if (mode.value === 'sobel-x') return { rows: 3, cols: 3, channels: 1, values: [-1, 0, 1, -2, 0, 2, -1, 0, 1] }
  if (mode.value === 'sobel-y') return { rows: 3, cols: 3, channels: 1, values: [-1, -2, -1, 0, 0, 0, 1, 2, 1] }
})
const radius = computed(() => weights.value?.cols)
watchEffect(() => {
  if (!props.compact && radius.value) selection.window = radius.value
})
onBeforeUnmount(() => {
  if (selection.window === radius.value) selection.window = undefined
})
const multiplication = computed(() => {
  if (!point.value || !base.value || !weights.value) return []
  const kernel = weights.value
  const border = String(props.config.options?.border ?? 'replicate')
  return windowValues(base.value, point.value, kernel.cols, border).map((row, y) => row.map((pixel, x) => {
    const weight = valueAt(kernel, x, y)
    return { ...pixel, weight, product: pixel.value * weight }
  }))
})
const sum = computed(() => multiplication.value.flat().reduce((acc, item) => acc + item.product, 0))
function at(id: string, channel = 0) {
  const image = values.value[id]
  const p = point.value
  return image && p ? valueAt(image, p.x, p.y, channel) : undefined
}
function coordinate(axis: 'x' | 'y', event: Event) {
  if (!base.value || !point.value) return
  const value = (event.target as HTMLInputElement).valueAsNumber
  if (!Number.isNaN(value)) selection.pixel = center(base.value, { ...point.value, [axis]: value })
}
const threshold = computed(() => Number(props.parameters?.threshold ?? 20))
const ring = computed(() => base.value && point.value && mode.value === 'fast-ring'
  ? fastRing(base.value, point.value, threshold.value) : [])
const candidates = computed(() => mode.value === 'fast-ring' ? pointList(values.value.data) : [])
const ringColor = { bright: '#d18a46', dark: '#665188', neutral: '#8f8c85', outside: '#d8d6d0' }
const ringState = { bright: '亮', dark: '暗', neutral: '未通过', outside: '图外' }
const direction = computed(() => at('angle') ?? 0)
const neighborPair = computed(() => {
  const image = values.value.squared
  const p = point.value
  if (!image || !p || mode.value !== 'nonmax') return []
  const quadrant = Math.round(direction.value / 45) % 4
  const [dx, dy] = [[1, 0], [1, 1], [0, 1], [-1, 1]][quadrant]
  return [-1, 1].map(side => {
    const x = p.x + dx * side
    const y = p.y + dy * side
    return { x, y, value: x >= 0 && y >= 0 && x < image.cols && y < image.rows ? valueAt(image, x, y) : 0 }
  })
})
const region = computed(() => {
  const label = at('labels')
  const component = values.value.labels
  const classes = values.value.classes
  if (mode.value !== 'hysteresis' || !label || !component || !classes || !point.value) return
  let count = 0
  let strong = 0
  let first: { x: number; y: number } | undefined
  for (let i = 0; i < component.values.length; i++) {
    if (component.values[i] !== label) continue
    count++
    if (classes.values[i] === 255) {
      strong++
      first ??= { x: i % component.cols, y: Math.floor(i / component.cols) }
    }
  }
  return { label, count, strong, first, window: windowValues(component, point.value, 7) }
})
</script>

<template>
  <figure class="pixel-evidence">
    <figcaption>{{ label }} <small v-if="provenance">{{ provenance }}</small></figcaption>
    <p v-if="compact" class="small muted">{{ ready ? '数据已就绪' : '待运行' }}</p>
    <p v-else-if="!point || !base" class="small muted">{{ empty || '运行对应步骤以查看数值' }}</p>
    <template v-else>
      <div class="coordinates">
        <label>X <input type="number" min="0" :max="base.cols - 1" :value="point.x" @change="coordinate('x', $event)"></label>
        <label>Y <input type="number" min="0" :max="base.rows - 1" :value="point.y" @change="coordinate('y', $event)"></label>
        <span>原图坐标 ({{ point.x }}, {{ point.y }})</span>
      </div>
      <template v-if="multiplication.length">
        <div class="matrices">
          <table v-for="(column, heading) in { 输入邻域: 'value', 核权重: 'weight', 逐格乘积: 'product' }" :key="heading">
            <caption>{{ heading }}</caption><tbody>
              <tr v-for="(row, y) in multiplication" :key="y">
                <td v-for="(item, x) in row" :key="x" :class="{ padded: item.padded, center: y === Math.floor(row.length / 2) && x === y }"
                  :title="'来源 (' + item.x + ', ' + item.y + ')'">
                  {{ numberText(item[column as 'value' | 'weight' | 'product']) }}
                  <small v-if="column === 'value' && item.padded">({{ item.x }},{{ item.y }})</small>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="small">带底色的边界格使用补边取样，括号内是原图坐标。{{ config.options?.border === 'reflect101' ? '反射时不重复最外一行或列。' : '边界值取自最近的图内位置。' }}</p>
        <p>乘积之和 {{ numberText(sum) }} · 实际响应 {{ at('response') === undefined ? '待运行' : numberText(at('response')) }}
          <span v-if="bindings.result"> · 取整并限制到 0–255 后 {{ numberText(at('result')) }}</span>
          <span v-else-if="mode === 'convolution'"> · 8 位输出待运行</span>
        </p>
      </template>
      <template v-else-if="ring.length">
        <p>中心灰度 {{ numberText(at('input')) }} · 阈值 {{ threshold }} · {{ ring.some(item => item.match) ? '有连续 9 点通过' : '没有连续 9 点通过' }}</p>
        <button v-if="candidates.length" type="button" @click="selection.pixel = candidates[0]">定位首个候选</button>
        <svg viewBox="0 0 220 220" role="img" aria-label="FAST 圆周 16 点取样">
          <circle cx="110" cy="110" r="84" stroke="#8f8378" fill="none" />
          <text x="110" y="110" text-anchor="middle">{{ numberText(at('input')) }}</text>
          <g v-for="(item, i) in ring" :key="i"
            :transform="'translate(' + (110 + 85 * Math.sin(i * Math.PI / 8)) + ',' + (110 + 85 * Math.cos(i * Math.PI / 8)) + ')'">
            <circle r="12" :fill="ringColor[item.state]" :stroke="item.match ? '#30190e' : 'none'" stroke-width="3" />
            <text y="4" text-anchor="middle" fill="white">{{ item.value ?? '—' }}</text>
            <title>第 {{ i + 1 }} 点 ({{ item.x }}, {{ item.y }}) · {{ ringState[item.state] }}</title>
          </g>
        </svg>
        <p class="small">橙色为更亮，紫色为更暗，灰色表示未通过。描边标记满足连续条件的采样点。</p>
      </template>
      <p v-else-if="mode === 'gray'">
        R {{ numberText(at('original', 0)) }} · G {{ numberText(at('original', 1)) }} · B {{ numberText(at('original', 2)) }}
        · 实际灰度 {{ numberText(at('gray')) }}
      </p>
      <template v-else-if="mode === 'polar'">
        <p>Gx {{ numberText(at('gx')) }} · Gy {{ numberText(at('gy')) }} · 平方幅值 {{ numberText(at('squared')) }}
          · 幅值 {{ numberText(at('magnitude')) }} · 方向 {{ at('magnitude') ? numberText(direction) + '°' : '平坦点无有效方向' }}</p>
        <svg v-if="at('magnitude')" viewBox="0 0 100 100" role="img" aria-label="梯度方向">
          <circle cx="50" cy="50" r="38" fill="none" stroke="#8f8378" />
          <path d="M50 50H86 M79 44L86 50L79 56" fill="none" stroke="#9e3e25" stroke-width="3"
            :transform="'rotate(' + direction + ' 50 50)'" />
        </svg>
      </template>
      <template v-else-if="mode === 'nonmax'">
        <p>中心平方幅值 {{ numberText(at('squared')) }} · 实际细化后 {{ numberText(at('thinned')) }}</p>
        <p class="small">按角度分箱推导的两侧比较位置：
          <span v-for="item in neighborPair" :key="item.x + ':' + item.y"> ({{ item.x }}, {{ item.y }}) = {{ numberText(item.value) }}</span>
        </p>
      </template>
      <p v-else-if="mode === 'threshold'">
        平方幅值 {{ numberText(at('thinned')) }} · 低阈值² {{ Number(parameters?.low ?? 50) ** 2 }}
        · 高阈值² {{ Number(parameters?.high ?? 150) ** 2 }} · 实际分类
        {{ at('classes') === 255 ? '255 强边缘' : at('classes') === 127 ? '127 弱候选' : at('classes') === 0 ? '0 背景' : '待运行' }}
      </p>
      <template v-else-if="mode === 'hysteresis'">
        <p v-if="region">区域 {{ region.label }} · {{ region.count }} 个候选 · {{ region.strong }} 个强边缘
          · {{ region.strong ? '保留' : '丢弃' }} · 输出 {{ numberText(at('edges')) }}</p>
        <p v-else>{{ bindings.labels ? '当前像素为背景' : '运行滞后连接后查看区域' }}</p>
        <button v-if="region?.first" type="button" @click="selection.pixel = region.first">定位区域内的强边缘</button>
        <table v-if="region" aria-label="局部八连通区域"><tbody><tr v-for="(row, y) in region.window" :key="y">
          <td v-for="(cell, x) in row" :key="x" :class="{ center: cell.value === region.label }">
            <button type="button" @click="selection.pixel = { x: cell.x, y: cell.y }">{{ cell.value }}</button>
          </td>
        </tr></tbody></table>
      </template>
    </template>
  </figure>
</template>

<style scoped>
.pixel-evidence { display: grid; gap: .5rem; min-width: 0; margin: 0; }
figcaption { font-weight: 600; }
small { font-weight: 400; }
.coordinates { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; }
input { width: 4rem; }
.matrices { display: flex; align-items: flex-start; gap: .5rem; overflow-x: auto; }
table { border-collapse: collapse; font-size: .8rem; font-variant-numeric: tabular-nums; }
td { text-align: right; padding: .15rem .3rem; border: 1px solid var(--color-border, #d9cfc0); }
td small { display: block; }
.center { background: #f5cfb6; }
.padded:not(.center) { background: #e4e9ef; }
svg { width: 100%; max-height: 12rem; }
</style>
