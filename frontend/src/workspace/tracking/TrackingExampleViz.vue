<script setup lang="ts">
import { computed } from 'vue'
import type { TrackingArchId } from './TrackingSidebar.vue'
import { evaluateHaarExample, evaluateTrackerExample, evaluateYunetExample } from './trackingExamples'

const props = defineProps<{
  arch: TrackingArchId
  operationId: string
  values: Record<string, unknown>
}>()

const num = (key: string, fallback: number) => {
  const raw = props.values[key]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
}

const scoreThreshold = computed(() => num('scoreThreshold', 0.6))
const lowScoreThreshold = computed(() => num('lowScoreThreshold', 0.2))
const iouThreshold = computed(() => num('iouThreshold', 0.3))
const maxAge = computed(() => num('maxAge', 20))
const detectInterval = computed(() => num('detectInterval', 1))

const yunetData = computed(() => evaluateYunetExample(scoreThreshold.value))
const haarData = computed(() => evaluateHaarExample(scoreThreshold.value))
const trackerData = computed(() =>
  evaluateTrackerExample(props.arch === 'sort' ? 'sort' : 'bytetrack', {
    scoreThreshold: scoreThreshold.value,
    lowScoreThreshold: lowScoreThreshold.value,
    iouThreshold: iouThreshold.value,
    maxAge: maxAge.value,
    detectInterval: detectInterval.value,
  }),
)
</script>

<template>
  <div class="ex-root" :data-arch="arch" :data-op="operationId">
    <div class="ex-banner">
      <span class="ex-badge">示例演算</span>
      <span class="small muted">以下为固定教学示例，数值随右侧参数滑块实时重算（非实时视频帧推理）。</span>
    </div>

    <!-- YuNet 节点示例 -->
    <template v-if="arch === 'yunet'">
      <div v-if="operationId === 'sample'" class="ex-block">
        <p class="small">固定 1280×720 原始帧等比缩放至 <strong>640×360</strong>（缩放系数 s = 0.50），转 BGR 张量送入网络。</p>
      </div>

      <div v-else-if="operationId === 'backbone' || operationId === 'fpn'" class="ex-block">
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr><th>层级</th><th>步幅</th><th>特征图尺寸</th><th>感受野分工</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in yunetData.scales" :key="row.level">
                <td><strong>{{ row.level }}</strong></td>
                <td>/{{ row.stride }}</td>
                <td><code>{{ row.shape }}</code></td>
                <td>{{ row.focus }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else-if="operationId === 'heads'" class="ex-block">
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr><th>候选</th><th>步幅</th><th>分类 cls</th><th>目标 obj</th><th>综合分 √(cls·obj)</th></tr>
            </thead>
            <tbody>
              <tr v-for="item in yunetData.candidates" :key="item.id">
                <td><strong>{{ item.id }}</strong></td>
                <td>/{{ item.stride }}</td>
                <td>{{ item.cls.toFixed(2) }}</td>
                <td>{{ item.obj.toFixed(2) }}</td>
                <td><strong>{{ item.score.toFixed(2) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else class="ex-block">
        <svg class="ex-svg" viewBox="0 0 640 360" aria-label="YuNet 候选解码与 NMS 示例">
          <rect width="640" height="360" fill="#0f172a" rx="6" />
          <g v-for="item in yunetData.candidates" :key="item.id">
            <rect
              :x="item.box[0]"
              :y="item.box[1]"
              :width="item.box[2]"
              :height="item.box[3]"
              fill="none"
              :stroke="item.status === '保留输出' ? '#22c55e' : item.status === 'NMS 抑制' ? '#f59e0b' : '#94a3b8'"
              :stroke-width="item.status === '保留输出' ? 3 : 2"
              :stroke-dasharray="item.status === '保留输出' ? undefined : '6 4'"
            />
            <text
              :x="item.box[0] + 4"
              :y="Math.max(18, item.box[1] - 6)"
              :fill="item.status === '保留输出' ? '#4ade80' : item.status === 'NMS 抑制' ? '#fbbf24' : '#cbd5e1'"
              font-size="14"
              font-weight="700"
            >
              {{ item.id }} · {{ item.score.toFixed(2) }} ({{ item.status }})
            </text>
          </g>
        </svg>
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr><th>候选</th><th>分数</th><th>位置 [x, y, w, h]</th><th>当前筛选结果 (阈值 {{ scoreThreshold.toFixed(2) }})</th></tr>
            </thead>
            <tbody>
              <tr v-for="item in yunetData.candidates" :key="item.id">
                <td><strong>{{ item.id }}</strong> · {{ item.note }}</td>
                <td>{{ item.score.toFixed(2) }}</td>
                <td><code>[{{ item.box.join(', ') }}]</code></td>
                <td>
                  <span
                    class="ex-pill"
                    :class="item.status === '保留输出' ? 'is-ok' : item.status === 'NMS 抑制' ? 'is-warn' : 'is-drop'"
                  >{{ item.status }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- Haar 节点示例 -->
    <template v-else-if="arch === 'haar'">
      <div v-if="operationId === 'sample' || operationId === 'gray'" class="ex-block">
        <p class="small">局部 4×4 均衡灰度示例（左暗眼窝 vs 右亮颧骨）：</p>
        <div class="ex-table-wrap">
          <table class="ex-table ex-table--compact">
            <tbody>
              <tr v-for="(row, rIdx) in haarData.grayPatch" :key="rIdx">
                <td v-for="(val, cIdx) in row" :key="cIdx">{{ val }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else-if="operationId === 'integral'" class="ex-block">
        <p class="small">
          右上 2×2 区域像素和：<code>S = I_br({{ haarData.workedRect.ibr }}) − I_tr({{ haarData.workedRect.itr }}) − I_bl({{ haarData.workedRect.ibl }}) + I_tl({{ haarData.workedRect.itl }}) = <strong>{{ haarData.workedRect.sum }}</strong></code>
        </p>
        <div class="ex-table-wrap">
          <table class="ex-table ex-table--compact">
            <tbody>
              <tr v-for="(row, rIdx) in haarData.integral" :key="rIdx">
                <td v-for="(val, cIdx) in row" :key="cIdx">{{ val }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else-if="operationId === 'scan' || operationId === 'cascade'" class="ex-block">
        <div class="ex-funnel">
          <div v-for="step in haarData.funnel" :key="step.stage" class="ex-funnel-row">
            <span>{{ step.stage }}</span>
            <div class="ex-bar-track">
              <div class="ex-bar-fill" :style="{ width: `${Math.max(4, (step.remaining / 12480) * 100)}%` }" />
            </div>
            <strong>{{ step.remaining.toLocaleString() }}</strong>
          </div>
        </div>
      </div>

      <div v-else class="ex-block">
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr><th>聚类</th><th>级联权重 w</th><th>映射分数 q</th><th>邻域合并数</th><th>筛选结果 (阈值 {{ scoreThreshold.toFixed(2) }})</th></tr>
            </thead>
            <tbody>
              <tr v-for="item in haarData.clusters" :key="item.id">
                <td><strong>{{ item.id }}</strong></td>
                <td>{{ item.rawWeight.toFixed(1) }}</td>
                <td>{{ item.score.toFixed(2) }}</td>
                <td>{{ item.neighbors }}</td>
                <td>
                  <span class="ex-pill" :class="item.kept ? 'is-ok' : 'is-drop'">
                    {{ item.kept ? '保留输出' : '低于阈值' }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <!-- ByteTrack / SORT 共用双人脸 #2 遮挡示例对照 -->
    <template v-else>
      <div v-if="operationId === 'predict'" class="ex-block">
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr><th>轨迹</th><th>角色</th><th>8 维状态 [cx, cy, w, h, vx, vy, vw, vh]</th><th>预测框 [x, y, w, h]</th></tr>
            </thead>
            <tbody>
              <tr v-for="t in trackerData.tracks" :key="t.trackId">
                <td><strong>#{{ t.trackId }}</strong></td>
                <td>{{ t.role }}</td>
                <td><code>{{ t.stateVec }}</code></td>
                <td><code>[{{ t.predictedBox.join(', ') }}]</code></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else-if="operationId === 'match'" class="ex-block">
        <p class="small">
          高分阈值 ≥ <strong>{{ scoreThreshold.toFixed(2) }}</strong> 时进入一阶段的高分框：
          <strong>{{ trackerData.highDets.map(d => `${d.id}(${d.score.toFixed(2)})`).join('、') || '无' }}</strong>；
          最低匹配 IoU ≥ <strong>{{ iouThreshold.toFixed(2) }}</strong>。
        </p>
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr>
                <th>预测轨迹 \ 高分框</th>
                <th v-for="det in trackerData.highDets" :key="det.id">{{ det.id }} ({{ det.score.toFixed(2) }})</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in trackerData.stage1Matrix" :key="row.trackId">
                <td><strong>#{{ row.trackId }}</strong></td>
                <td v-for="cell in row.cells" :key="cell.detId">
                  <span class="ex-pill" :class="cell.matched ? 'is-ok' : 'is-drop'">
                    IoU {{ cell.iou.toFixed(2) }} · 代价 {{ cell.cost.toFixed(2) }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else-if="operationId === 'rescue'" class="ex-block">
        <p class="small">
          <span class="ex-pill" :class="trackerData.rescue.rescued ? 'is-ok' : 'is-warn'">
            {{ trackerData.rescue.rescued ? '挽救成功 · 延续 #2' : '未挽救 · #2 进入丢失缓冲' }}
          </span>
          {{ trackerData.rescue.reason }}
        </p>
      </div>

      <div v-else class="ex-block">
        <p v-if="trackerData.bypassConfigured" class="small ex-bypass-note">
          跳帧预测旁路已配置（detectInterval = {{ detectInterval }}）：中间 {{ detectInterval - 1 }} 帧绕过检测，直接沿用 Kalman 预测外推位置。
        </p>
        <div class="ex-table-wrap">
          <table class="ex-table">
            <thead>
              <tr><th>轨迹</th><th>当前状态</th><th>判定依据</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in trackerData.managedTracks" :key="row.trackId">
                <td><strong>#{{ row.trackId }}</strong></td>
                <td>
                  <span
                    class="ex-pill"
                    :class="row.status.includes('活跃') || row.status.includes('新建') ? 'is-ok' : row.status.includes('移除') ? 'is-drop' : 'is-warn'"
                  >{{ row.status }}</span>
                </td>
                <td>{{ row.detail }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ex-root {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.ex-banner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ex-badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--color-primary-hover);
  background: var(--color-primary-soft);
}

.ex-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.ex-svg {
  width: 100%;
  max-width: 480px;
  height: auto;
  border-radius: var(--radius-sm);
  border: 1px solid var(--color-line);
}

.ex-table-wrap {
  overflow-x: auto;
  max-width: 100%;
}

.ex-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ex-table th,
.ex-table td {
  padding: 6px 8px;
  text-align: left;
  border-bottom: 1px solid var(--color-line);
}

.ex-table th {
  color: var(--color-muted);
  font-weight: 600;
}

.ex-table--compact {
  width: auto;
}

.ex-table--compact td {
  text-align: right;
  border: 1px solid var(--color-line);
  min-width: 42px;
}

.ex-pill {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
}

.ex-pill.is-ok {
  color: #166534;
  background: #dcfce7;
}

.ex-pill.is-warn {
  color: #92400e;
  background: #fef3c7;
}

.ex-pill.is-drop {
  color: #475569;
  background: #e2e8f0;
}

.ex-funnel {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ex-funnel-row {
  display: grid;
  grid-template-columns: 110px minmax(0, 1fr) 62px;
  align-items: center;
  gap: 8px;
  font-size: 0.78rem;
}

.ex-bar-track {
  height: 10px;
  border-radius: 999px;
  background: var(--color-stage);
  overflow: hidden;
}

.ex-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--color-primary);
}

.ex-bypass-note {
  padding: 6px 10px;
  border-radius: var(--radius-sm);
  background: var(--wb-done-bg, #dcfce7);
  color: var(--wb-done-text, #166534);
  margin: 0;
}
</style>
