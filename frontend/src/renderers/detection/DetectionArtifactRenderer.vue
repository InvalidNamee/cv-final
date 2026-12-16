<script setup lang="ts">
import { computed } from 'vue'
import BackendPng from '../shared/BackendPng.vue'
import { useRenderData, type DataRendererProps } from '../shared/renderData'

type Payload = Record<string, any>

const props = defineProps<DataRendererProps>()
const data = useRenderData<Payload>(props)
const kind = computed(() => data.value?.kind)

function percent(value: number) {
  return (100 * value).toFixed(1) + '%'
}

const scoreBars = computed(() => {
  const histogram = data.value?.histogram
  if (!histogram?.counts?.length) return []
  const max = Math.max(...histogram.counts, 1)
  return histogram.counts.map((count: number, index: number) => ({
    count,
    height: Math.max(2, (100 * count) / max),
    label: `${Number(histogram.edges[index]).toFixed(2)}–${Number(histogram.edges[index + 1]).toFixed(2)}`,
  }))
})

const orientationBars = computed(() => {
  const histogram = data.value?.histogram
  const labels = data.value?.binLabels
  if (!Array.isArray(labels) || !Array.isArray(histogram)) return []
  const max = Math.max(...histogram, 1e-6)
  return histogram.map((value: number, index: number) => ({
    value, height: Math.max(2, (100 * value) / max), label: labels[index],
  }))
})

const presetChips = computed(() => {
  const preset = data.value?.preset
  return preset ? [
    `sigma ${preset.sigma}`,
    `k ${preset.kValues.join(' / ')}`,
    `图像 ${preset.imageSpaces.join('、')}`,
    `策略 ${preset.strategies.join('、')}`,
  ] : []
})
</script>

<template>
  <section v-if="data" class="wb-stack small" :aria-label="data.kindLabel ?? '检测中间产物'">
    <div v-if="data.skipped" class="wb-subblock small muted">{{ data.reason ?? '本步已跳过' }}</div>

    <template v-else-if="kind === 'pyramid'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.levels.length }} 个尺度</span>
        <span class="wb-chip">工作尺度 {{ data.workWidth }}×{{ data.workHeight }}（×{{ data.workScale.toFixed(2) }}）</span>
        <span class="wb-chip">窗口 {{ data.windowSize.join('×') }}</span>
        <span class="wb-chip">步长 ×{{ data.scaleStep }}</span>
      </div>
      <BackendPng :base64="data.imageBase64" label="金字塔工作尺度原图" />
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="尺度金字塔层级">
          <thead><tr><th>层级</th><th>缩放</th><th>尺寸</th><th>窗口数</th><th>过阈值</th></tr></thead>
          <tbody>
            <tr v-for="(level, index) in data.levels" :key="index">
              <th scope="row">{{ index }}</th>
              <td class="numeric">{{ level.scale.toFixed(3) }}</td>
              <td>{{ level.width }}×{{ level.height }}</td>
              <td class="numeric">{{ level.windows }}</td>
              <td class="numeric">{{ level.candidates }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'windows'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">采样窗口 {{ data.total }}</span>
        <span class="wb-chip">过阈值 {{ data.candidates }}</span>
        <span class="wb-chip">步幅 {{ data.winStride }} px</span>
        <span class="wb-chip wb-chip--muted">块步幅 {{ data.blockStride }} px</span>
      </div>
      <BackendPng v-if="data.imageBase64" :base64="data.imageBase64" label="密集滑窗位置（前 240 个）" />
      <p class="small muted">窗口按各尺度实际位置映射回原图；图中只绘制前 {{ data.shownWindows }} 个采样窗口。</p>
    </template>

    <template v-else-if="kind === 'hog'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">判别分数 {{ Number(data.score).toFixed(3) }}</span>
        <span class="wb-chip">描述子 {{ data.descriptorLength }} 维</span>
        <span class="wb-chip">{{ data.blockCount }} 个块</span>
        <span class="wb-chip wb-chip--muted">L2 {{ Number(data.l2Norm).toFixed(2) }}</span>
      </div>
      <BackendPng :base64="data.windowImageBase64" label="代表窗口与 HOG 元胞 / 块网格" />
      <div class="histograms">
        <div class="hist-card">
          <span class="hist-title">9 方向能量分布</span>
          <ol class="histogram" role="img" aria-label="HOG 方向能量直方图">
            <li v-for="bar in orientationBars" :key="bar.label" :style="{ height: bar.height + '%' }" :title="`${bar.label}：${bar.value.toFixed(4)}`" />
          </ol>
        </div>
      </div>
    </template>

    <template v-else-if="kind === 'scores'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">阈值 {{ data.threshold }}</span>
        <span class="wb-chip">候选 {{ data.candidateCount }}</span>
        <span class="wb-chip">非负 {{ data.positiveCount }}</span>
      </div>
      <ol class="histogram" role="img" aria-label="滑窗判别分数分布">
        <li v-for="(bar, index) in scoreBars" :key="index" :style="{ height: bar.height + '%' }" :title="`${bar.label}：${bar.count} 个窗口`" />
      </ol>
      <div class="wb-meta-row">
        <span v-for="(value, index) in data.topScores.slice(0, 6)" :key="index" class="wb-chip wb-chip--muted">Top {{ Number(index) + 1 }} · {{ Number(value).toFixed(3) }}</span>
      </div>
    </template>

    <template v-else-if="kind === 'nms'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">抑制前 {{ data.before }}</span>
        <span class="wb-chip">抑制后 {{ data.keptIndices?.length ?? data.after }}</span>
        <span v-if="data.keptIndices" class="wb-chip">最终 {{ data.after }}</span>
        <span class="wb-chip">IoU {{ data.iouThreshold }}</span>
        <span v-if="data.scoreThreshold !== undefined" class="wb-chip wb-chip--muted">分数阈值 {{ data.scoreThreshold }}</span>
      </div>
      <div class="ws-two">
        <BackendPng :base64="data.beforeImageBase64" label="抑制前的候选框" />
        <BackendPng :base64="data.afterImageBase64" label="抑制后的最终框" />
      </div>
      <p v-if="data.decodedScale" class="small muted">{{ data.decodedScale }}</p>
    </template>

    <template v-else-if="kind === 'segmentation'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.regionCount }} 个初始区域</span>
        <span v-for="chip in presetChips" :key="chip" class="wb-chip wb-chip--muted">{{ chip }}</span>
      </div>
      <BackendPng :base64="data.imageBase64" label="初始过分割标签图" />
      <p class="small muted">首路颜色空间为 HSV，图分割参数 k={{ data.initial.k }}、min_size={{ data.initial.minSize }}、sigma={{ data.preset.sigma }}。</p>
    </template>

    <template v-else-if="kind === 'merge'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">候选总数 {{ data.candidateTotal }}</span>
        <span class="wb-chip">预设 {{ data.strategy }}</span>
      </div>
      <div class="wb-meta-row">
        <span v-for="strategy in data.strategies" :key="strategy" class="wb-chip wb-chip--muted">{{ strategy }}</span>
      </div>
      <p class="small muted">库只返回合并后的候选框，不暴露逐次合并顺序；k 值集合 {{ data.kValues.join(' / ') }}，图像通道 {{ data.imageSpaces.join('、') }}。</p>
    </template>

    <template v-else-if="kind === 'preprocess'">
      <template v-if="data.inputShape">
        <div class="wb-meta-row">
          <span class="wb-chip wb-chip--accent">输入 {{ data.inputShape.join('×') }}</span>
          <span class="wb-chip">缩放 ×{{ data.scale.toFixed(3) }}</span>
          <span class="wb-chip">补边 左 {{ Math.round(data.pad[0]) }} · 上 {{ Math.round(data.pad[1]) }}</span>
        </div>
        <BackendPng :base64="data.imageBase64" label="等比缩放与补边后的网络输入" />
      </template>
      <template v-else>
        <div class="wb-meta-row">
          <span class="wb-chip wb-chip--accent">归一化后 {{ data.tensorShape.join('×') }}</span>
          <span class="wb-chip">缩放后 {{ data.resizedShape.join('×') }}</span>
          <span class="wb-chip wb-chip--muted">短边 {{ data.minSize }} · 长边 ≤ {{ data.maxSize }}</span>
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
    </template>

    <template v-else-if="kind === 'features'">
      <span class="wb-chip wb-chip--accent">{{ data.kindLabel }}</span>
      <div v-for="item in data.items" :key="item.id" class="feature-item">
        <div class="wb-meta-row">
          <span class="wb-chip">{{ item.label }}</span>
          <code class="wb-code-pill">{{ item.layerName }}</code>
          <span class="wb-chip wb-chip--muted">{{ item.shape.join(' × ') }}</span>
        </div>
        <div class="ws-two">
          <BackendPng :base64="item.meanMapBase64" :label="item.label + '均值热力图'" />
          <BackendPng :base64="item.topChannelsBase64" :label="'高响应通道 ' + item.topChannelIndices.join('、')" />
        </div>
        <div class="wb-meta-row">
          <span class="wb-chip wb-chip--muted">均值 {{ item.activationSummary.mean.toFixed(3) }}</span>
          <span class="wb-chip wb-chip--muted">标准差 {{ item.activationSummary.std.toFixed(3) }}</span>
          <span class="wb-chip wb-chip--muted">正激活 {{ percent(item.activationSummary.activeRatio) }}</span>
        </div>
      </div>
    </template>

    <template v-else-if="kind === 'rpn'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">区域提议 {{ data.proposalCount }}</span>
        <span class="wb-chip">锚框 {{ data.anchorCount }}</span>
        <span class="wb-chip wb-chip--muted">每位置 {{ data.anchorsPerLocation.join(' / ') }}</span>
        <span class="wb-chip wb-chip--muted">内部 NMS {{ data.nmsThreshold }} · 保留 {{ data.postNmsTopN }}</span>
      </div>
      <BackendPng :base64="data.imageBase64" label="前若干区域提议框" />
      <div class="wb-meta-row">
        <span v-for="(value, index) in data.topObjectness.slice(0, 6)" :key="index" class="wb-chip wb-chip--muted">筛选前概率 {{ Number(value).toFixed(3) }}</span>
      </div>
    </template>

    <template v-else-if="kind === 'roi'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.proposalCount }} 个对齐区域</span>
        <span class="wb-chip">张量 {{ data.pooledShape.join('×') }}</span>
        <span class="wb-chip wb-chip--muted">{{ data.channels }} 通道 · {{ data.spatialSize.join('×') }}</span>
      </div>
      <div class="ws-two">
        <BackendPng :base64="data.summary.meanMapBase64" label="RoIAlign 对齐区域均值响应" />
        <BackendPng :base64="data.headFeature.topChannelsBase64" label="双头共享全连接特征通道" />
      </div>
    </template>

    <template v-else-if="kind === 'classification'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.proposalCount }} 个提议</span>
        <span class="wb-chip">{{ data.classCount }} 个 COCO 前景类</span>
        <span class="wb-chip">过阈值 {{ data.positiveCount }}（{{ percent(data.positiveRatio) }}）</span>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="区域提议分类分数">
          <thead><tr><th>提议</th><th>类别</th><th>分数</th></tr></thead>
          <tbody>
            <tr v-for="(entry, index) in data.topScores" :key="index">
              <th scope="row">#{{ entry.proposalIndex }}</th>
              <td>{{ entry.labelZh }} · {{ entry.label }}</td>
              <td class="numeric">{{ Number(entry.score).toFixed(4) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'regression'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.proposalCount }} 个提议</span>
        <span class="wb-chip">平均绝对偏移 {{ Number(data.stats.meanAbs).toFixed(4) }}</span>
        <span class="wb-chip">最大偏移 {{ Number(data.stats.maxAbs).toFixed(3) }}</span>
      </div>
      <p class="small muted">{{ data.stats.decodedField }}</p>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="框回归偏移样本">
          <thead><tr><th>提议</th><th>dx</th><th>dy</th><th>dw</th><th>dh</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in data.sample" :key="index">
              <th scope="row">#{{ data.sources?.[index]?.proposalIndex ?? index }} {{ data.sources?.[index]?.labelZh }}</th>
              <td v-for="(value, position) in row" :key="position" class="numeric">{{ Number(value).toFixed(4) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>

    <template v-else-if="kind === 'heads'">
      <div class="wb-meta-row">
        <span class="wb-chip wb-chip--accent">{{ data.scales.length }} 个预测尺度</span>
        <span class="wb-chip">{{ data.classes }} 个 COCO 类别</span>
        <span class="wb-chip wb-chip--muted">无锚框 · 每格 1 个预测</span>
      </div>
      <div class="wb-table-wrap">
        <table class="wb-table" aria-label="三尺度预测响应">
          <thead><tr><th>尺度</th><th>步长</th><th>网格</th><th>锚点</th><th>平均分</th><th>最高分</th><th>过阈值</th><th>框距离 ltrb</th></tr></thead>
          <tbody>
            <tr v-for="scale in data.scales" :key="scale.id">
              <th scope="row">{{ scale.id }}</th>
              <td>{{ scale.stride }}</td>
              <td>{{ scale.grid.join('×') }}</td>
              <td class="numeric">{{ scale.anchors }}</td>
              <td class="numeric">{{ Number(scale.meanScore).toFixed(4) }}</td>
              <td class="numeric">{{ Number(scale.maxScore).toFixed(4) }}</td>
              <td class="numeric">{{ scale.aboveThreshold }}</td>
              <td class="numeric">{{ scale.boxDistances.map((value: number) => value.toFixed(2)).join(' / ') }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
  <p v-else class="small muted">{{ empty ?? '运行后查看' }}</p>
</template>

<style scoped>
.ws-two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: var(--space-2); }
.feature-item {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
}
.histograms { display: grid; gap: var(--space-2); }
.hist-card {
  display: grid;
  gap: 0.35rem;
  padding: 0.45rem 0.55rem;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
  background: var(--color-panel);
}
.hist-title { font-size: 0.76rem; font-weight: 600; }
.histogram {
  display: flex;
  align-items: end;
  gap: 1px;
  height: 3.4rem;
  padding: 0.25rem;
  margin: 0;
  list-style: none;
  border-radius: 4px;
  background: var(--color-stage);
}
.histogram li { flex: 1 1 0; min-height: 1px; border-radius: 2px 2px 0 0; background: var(--color-primary); }
</style>
