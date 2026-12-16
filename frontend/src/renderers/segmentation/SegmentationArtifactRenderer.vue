<script setup lang="ts">
import { computed } from 'vue'
import ThresholdProbe from './ThresholdProbe.vue'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

type Payload = Record<string, any>

const props = defineProps<DataRendererProps>()
const data = useRenderData<Payload>(props)
const kind = computed(() => data.value?.kind)

const histogramBars = computed(() => {
  const counts = data.value?.histogram?.counts
  if (!Array.isArray(counts) || !counts.length) return []
  const max = Math.max(...counts, 1)
  return counts.map((count: number, index: number) => ({
    count, index, height: Math.max(1, (100 * count) / max),
  }))
})

const thresholdPercent = computed(() => {
  const threshold = Number(data.value?.threshold ?? data.value?.varianceAtThreshold ?? 0)
  return Number.isFinite(threshold) ? Math.min(100, Math.max(0, (threshold / 255) * 100)) : 0
})

const variancePoints = computed(() => {
  const candidates = data.value?.candidates
  if (!Array.isArray(candidates) || !candidates.length) return ''
  const max = Math.max(...candidates.map((item: { variance: number }) => item.variance), 1e-6)
  return candidates.map((item: { threshold: number; variance: number }) =>
    `${(item.threshold / 255) * 100},${40 - (item.variance / max) * 36}`).join(' ')
})

const scatter = computed(() => {
  const points = data.value?.scatter?.points
  if (!Array.isArray(points) || !points.length) return []
  const centers = data.value?.scatter?.centers ?? []
  const colors = new Map<number, { x: number; y: number; blue: number }>(
    centers.map((center: { index: number; x: number; y: number; blue: number }) => [center.index, center]))
  return points.slice(0, 320).map((point: { x: number; y: number; blue: number; cluster: number }, index: number) => {
    const center = colors.get(point.cluster) ?? point
    return {
      key: index,
      cx: Math.min(99, Math.max(1, point.x * 100)),
      cy: Math.min(99, Math.max(1, 100 - point.y * 100)),
      color: `rgb(${Math.round(center.x * 255)}, ${Math.round(center.y * 255)}, ${Math.round(center.blue * 255)})`,
    }
  })
})

const scatterCenters = computed(() => {
  const centers = data.value?.scatter?.centers
  if (!Array.isArray(centers)) return []
  return centers.map((center: { index: number; x: number; y: number; blue: number }) => ({
    index: center.index,
    cx: center.x * 100,
    cy: 100 - center.y * 100,
    color: `rgb(${Math.round(center.x * 255)}, ${Math.round(center.y * 255)}, ${Math.round(center.blue * 255)})`,
  }))
})

function colorOf(rgb: number[]) {
  return `rgb(${rgb.map(value => Math.round(value)).join(', ')})`
}
</script>

<template>
  <section v-if="data" class="wb-stack small" :aria-label="data.kindLabel ?? '分割中间产物'">
    <template v-if="kind === 'gray'">
      <BackendPng :base64="data.imageBase64" label="灰度图" />
      <div class="wb-meta-row">
        <span class="wb-chip">灰度均值 {{ data.stats.mean }}</span>
        <span class="wb-chip wb-chip--muted">最小 {{ data.stats.min }} · 最大 {{ data.stats.max }}</span>
      </div>
      <div v-if="histogramBars.length" class="histogram-wrap">
        <div class="histogram" role="img" aria-label="灰度直方图">
          <span v-for="bar in histogramBars" :key="bar.index" :style="{ height: bar.height + '%' }"
            :title="`灰度 ${bar.index}：${bar.count}`" />
        </div>
      </div>
    </template>

    <template v-else-if="kind === 'source'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">模式 {{ data.mode }}</span>
        <span v-if="data.threshold !== undefined" class="wb-chip">实际阈值 {{ data.threshold }}</span>
        <span v-if="data.blockSize" class="wb-chip">窗口 {{ data.blockSize }} · C={{ data.offsetC }}</span>
      </div>
      <template v-if="data.mode === 'adaptive'">
        <ThresholdProbe v-if="data?.pixelDataBase64" :source="data" :preview="data.thresholdMapBase64" label="局部阈值图" />
        <BackendPng v-else :base64="data.thresholdMapBase64" label="局部阈值图" />
        <div class="wb-meta-row">
          <span class="wb-chip wb-chip--muted">阈值范围 {{ data.thresholdMin }}–{{ data.thresholdMax }}</span>
          <span class="wb-chip wb-chip--muted">窗口均值 {{ data.localMeanMin }}–{{ data.localMeanMax }}</span>
          <span class="wb-chip wb-chip--muted">逐像素核对差异 {{ data.mismatchPixels }}</span>
        </div>
        <p class="small muted">局部模式没有单一全局阈值，图中颜色表示每个像素的局部均值阈值。</p>
      </template>
      <template v-else>
        <div v-if="histogramBars.length" class="histogram-wrap">
          <div class="histogram" role="img" aria-label="阈值直方图">
            <span v-for="bar in histogramBars" :key="bar.index" :style="{ height: bar.height + '%' }"
              :title="`灰度 ${bar.index}：${bar.count}`" />
          </div>
          <span class="threshold-marker" :style="{ left: thresholdPercent + '%' }" aria-label="实际阈值位置" />
        </div>
        <div v-if="data.mode === 'otsu'" class="variance-card">
          <span class="small muted">候选阈值与类间方差</span>
          <svg viewBox="0 0 100 40" role="img" aria-label="Otsu 类间方差曲线" preserveAspectRatio="none">
            <polyline :points="variancePoints" fill="none" stroke="var(--color-primary)" stroke-width="1" />
          </svg>
          <span class="small muted">曲线在空类边界处不取点；阈值 {{ data.threshold }} 的方差 {{ data.varianceAtThreshold }}</span>
        </div>
      </template>
    </template>

    <template v-else-if="kind === 'mask'">
      <ThresholdProbe v-if="data.probeSource?.pixelDataBase64" :source="data.probeSource" :preview="data.imageBase64" label="二值掩码" />
        <BackendPng v-else :base64="data.imageBase64" label="二值掩码" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">前景 {{ (data.foregroundShare * 100).toFixed(1) }}%</span>
      </div>
      <div v-if="data.probes?.length" class="wb-table-wrap">
        <table class="wb-table" aria-label="像素阈值对照">
          <thead><tr><th>坐标</th><th>灰度 I</th><th>阈值 T</th><th>判定</th></tr></thead>
          <tbody>
            <tr v-for="point in data.probes" :key="`${point.x}-${point.y}`">
              <th scope="row">({{ point.x }}, {{ point.y }})</th>
              <td class="numeric">{{ point.gray }}</td>
              <td class="numeric">{{ point.threshold }}</td>
              <td>{{ point.foreground ? '前景' : '背景' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'samples'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.pixelCount }} 个像素样本</span>
        <span class="wb-chip wb-chip--muted">散点抽样 {{ data.sampleCount }}</span>
      </div>
      <svg class="scatter" viewBox="0 0 100 100" role="img" aria-label="RGB 像素散点与簇中心">
        <circle v-for="point in scatter" :key="point.key" :cx="point.cx" :cy="point.cy" r="1.2" :fill="point.color" opacity="0.75" />
        <circle v-for="center in scatterCenters" :key="'c' + center.index" :cx="center.cx" :cy="center.cy" r="2.6"
          :fill="center.color" stroke="var(--color-text)" stroke-width="0.6" />
        <text x="50" y="98" text-anchor="middle" class="axis">R / 255</text>
        <text x="3" y="50" text-anchor="middle" transform="rotate(-90 3 50)" class="axis">G / 255</text>
      </svg>
      <BackendPng :base64="data.imageBase64" label="采样图像" />
    </template>

    <template v-else-if="kind === 'clusters'">
      <BackendPng :base64="data.pseudocolorBase64" label="颜色簇伪彩图" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">簇内平方距离和 {{ data.compactness }}</span>
        <span class="wb-chip wb-chip--muted">最多 {{ data.iterationsMax }} 次迭代</span>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="颜色簇中心">
          <thead><tr><th>编号</th><th>伪彩</th><th>中心色</th><th>像素数</th><th>占比</th></tr></thead>
          <tbody>
            <tr v-for="center in data.centers" :key="center.index">
              <th scope="row">{{ center.index }}</th>
              <td><span class="swatch" :style="{ background: colorOf(center.displayColor) }" :aria-label="`簇 ${center.index} 伪彩`" /></td>
              <td><span class="swatch" :style="{ background: colorOf(center.color) }" /> RGB {{ center.color.join(', ') }}</td>
              <td class="numeric">{{ center.pixelCount }}</td>
              <td class="numeric">{{ (center.share * 100).toFixed(1) }}%</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'features'">
      <span class="wb-chip wb-chip--accent">{{ data.kindLabel }}</span>
      <div v-for="item in data.items" :key="item.id" class="feature-item">
        <div class="wb-meta-row">
          <span class="wb-chip">{{ item.label }}</span>
          <code class="wb-code-pill">{{ item.layerName }}</code>
          <span class="wb-chip wb-chip--muted">{{ item.shape.join(' × ') }}</span>
        </div>
        <div class="two-up">
          <BackendPng :base64="item.meanMapBase64" :label="item.label + '均值热力图'" />
          <BackendPng :base64="item.topChannelsBase64" :label="'高响应通道 ' + item.topChannelIndices.join('、')" />
        </div>
        <div v-if="item.values?.length" class="gate-bars" role="img" :aria-label="item.label + '通道数值'">
          <span v-for="(value, index) in item.values" :key="index" :style="{ height: (value * 100) + '%' }"
            :title="`通道 ${index}：${value}`" />
        </div>
        <div class="wb-meta-row">
          <span class="wb-chip wb-chip--muted">均值 {{ item.activationSummary.mean.toFixed(3) }}</span>
          <span class="wb-chip wb-chip--muted">标准差 {{ item.activationSummary.std.toFixed(3) }}</span>
        </div>
      </div>
    </template>

    <template v-else-if="kind === 'preprocess'">
      <BackendPng :base64="data.imageBase64" label="缩放后的网络输入" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">张量 {{ data.tensorShape.join(' × ') }}</span>
        <span class="wb-chip wb-chip--muted">μ [{{ data.mean.join(', ') }}]</span>
        <span class="wb-chip wb-chip--muted">σ [{{ data.std.join(', ') }}]</span>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="归一化通道统计">
          <thead><tr><th>通道</th><th>最小</th><th>最大</th><th>均值</th><th>标准差</th></tr></thead>
          <tbody>
            <tr v-for="channel in ['R', 'G', 'B']" :key="channel">
              <th scope="row">{{ channel }}</th>
              <td v-for="stat in ['min', 'max', 'mean', 'std']" :key="stat">{{ Number(data.channelStats[channel][stat]).toFixed(3) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'logits'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.classCount }} 类输出</span>
        <span class="wb-chip wb-chip--muted">形状 {{ data.shape.join(' × ') }}</span>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="类别平均得分">
          <thead><tr><th>类别</th><th>平均 Softmax</th></tr></thead>
          <tbody>
            <tr v-for="item in data.topClasses" :key="item.index">
              <th scope="row">{{ item.labelZh }} · {{ item.label }}</th>
              <td class="numeric">{{ Number(item.score).toFixed(4) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'binary'">
      <BackendPng :base64="data.imageBase64" label="Otsu 二值图" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">Otsu 阈值 {{ data.otsuThreshold }}</span>
        <span class="wb-chip">前景 {{ (data.foregroundShare * 100).toFixed(1) }}%</span>
      </div>
    </template>

    <template v-else-if="kind === 'opened'">
      <BackendPng :base64="data.imageBase64" label="开运算去噪图" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">核 {{ data.kernelSize }}×{{ data.kernelSize }}</span>
        <span class="wb-chip">前景 {{ (data.foregroundShare * 100).toFixed(1) }}%</span>
      </div>
    </template>

    <template v-else-if="kind === 'distance'">
      <BackendPng :base64="data.imageBase64" label="距离变换热图" />
      <div class="wb-meta-row"><span class="wb-chip wb-chip--accent">最大距离 {{ data.maxDistance }}</span></div>
    </template>

    <template v-else-if="kind === 'seeds'">
      <BackendPng :base64="data.imageBase64" label="前景种子叠加" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">种子 {{ data.count }} 个</span>
        <span class="wb-chip">比例 {{ data.ratio }}</span>
      </div>
    </template>

    <template v-else-if="kind === 'background'">
      <BackendPng :base64="data.imageBase64" label="确定背景叠加" />
      <div class="wb-meta-row"><span class="wb-chip wb-chip--accent">膨胀 {{ data.iterations }} 次</span></div>
    </template>

    <template v-else-if="kind === 'unknown'">
      <BackendPng :base64="data.imageBase64" label="未知带叠加" />
      <div class="wb-meta-row"><span class="wb-chip wb-chip--accent">未知带 {{ (data.share * 100).toFixed(1) }}%</span></div>
    </template>

    <template v-else-if="kind === 'markers'">
      <BackendPng :base64="data.imageBase64" label="区域标记图" />
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">标记 {{ data.count }} 个</span>
        <span class="wb-chip wb-chip--muted">{{ data.note }}</span>
      </div>
    </template>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>

<style scoped>
.histogram-wrap { position: relative; }
.histogram {
  display: flex;
  align-items: end;
  gap: 1px;
  height: 4.5rem;
  padding: 0.25rem;
  border-radius: 4px;
  background: var(--color-stage);
}
.histogram span { flex: 1 1 0; min-width: 1px; min-height: 1px; border-radius: 1px 1px 0 0; background: var(--color-primary); }
.threshold-marker {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--color-primary-hover);
  box-shadow: 0 0 0 1px var(--color-panel);
  pointer-events: none;
}
.variance-card {
  display: grid;
  gap: 0.3rem;
  padding: 0.45rem 0.55rem;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
}
.variance-card svg { width: 100%; height: 4rem; background: var(--color-stage); border-radius: 4px; }
.scatter { width: 100%; height: 12rem; background: var(--color-stage); border-radius: var(--radius-sm); }
.scatter .axis { fill: var(--color-muted); font-size: 4px; }
.gate-bars {
  display: flex;
  align-items: end;
  gap: 1px;
  height: 3.4rem;
  padding: 0.25rem;
  border-radius: 4px;
  background: var(--color-stage);
}
.gate-bars span { flex: 1 1 0; min-height: 1px; border-radius: 1px 1px 0 0; background: var(--color-primary); }
.two-up { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); gap: var(--space-2); }
.feature-item {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
}
.swatch { display: inline-block; width: 1rem; height: 1rem; border-radius: 3px; border: 1px solid var(--color-line); vertical-align: middle; }
</style>
